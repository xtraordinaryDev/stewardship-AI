from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from azure.ai.projects import AIProjectClient
from azure.identity import AzureCliCredential, ClientSecretCredential, DefaultAzureCredential
import logging
from pathlib import Path
from typing import List, Dict, Any, Optional
import asyncio
import os
import time
from threading import Lock

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

CONNECTION_STRING = os.getenv(
    "AZURE_AI_CONNECTION_STRING",
    "eastus2.api.azureml.ms;f00077ae-f9ac-43a7-8c5f-d3cf3c2fa1b3;rg-LJE-Admin-3003_ai;xthurman-5065",
)
AGENT_ID = os.getenv("AZURE_AGENT_ID", "asst_1hwnL3HHohq44FgH8gBK2BEV")
SDK_TIMEOUT_SECONDS = float(os.getenv("SDK_TIMEOUT_SECONDS", "90"))

app = FastAPI(title="Northland Habitat AI API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def build_credential():
    """
    Credential resolution order:
      1. Service principal env vars (AZURE_TENANT_ID + AZURE_CLIENT_ID + AZURE_CLIENT_SECRET)
         → Used in Cloud Run / any non-Azure production environment.
      2. AzureCliCredential — used locally when 'az login' is active.
      3. DefaultAzureCredential fallback (managed identity, etc.).
    """
    tenant_id = os.getenv("AZURE_TENANT_ID")
    client_id = os.getenv("AZURE_CLIENT_ID")
    client_secret = os.getenv("AZURE_CLIENT_SECRET")

    if tenant_id and client_id and client_secret:
        logger.info("Using ClientSecretCredential (service principal)")
        return ClientSecretCredential(
            tenant_id=tenant_id,
            client_id=client_id,
            client_secret=client_secret,
        )

    # Local dev — try Azure CLI first (fast, no IMDS probe)
    running_in_azure = bool(os.getenv("WEBSITE_INSTANCE_ID"))
    if not running_in_azure:
        try:
            cred = AzureCliCredential()
            cred.get_token("https://management.azure.com/.default")
            logger.info("Using AzureCliCredential (local dev)")
            return cred
        except Exception as e:
            logger.warning(f"AzureCliCredential failed: {e}")

    try:
        cred = DefaultAzureCredential(
            exclude_interactive_browser_credential=True,
            exclude_managed_identity_credential=not running_in_azure,
            exclude_visual_studio_code_credential=running_in_azure,
            exclude_shared_token_cache_credential=running_in_azure,
            exclude_azure_cli_credential=running_in_azure,
            exclude_azure_powershell_credential=running_in_azure,
            exclude_developer_cli_credential=running_in_azure,
        )
        logger.info("Using DefaultAzureCredential")
        return cred
    except Exception as e:
        logger.error(f"DefaultAzureCredential failed: {e}")
        raise RuntimeError(
            "No valid Azure credential found. "
            "Set AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET for production, "
            "or run 'az login' locally."
        ) from e


try:
    credential = build_credential()
    project_client = AIProjectClient.from_connection_string(
        credential=credential,
        conn_str=CONNECTION_STRING,
    )
    logger.info("Azure AI Project client initialized")
except Exception as e:
    logger.error(f"Failed to initialize Azure AI client: {e}")
    raise

# Per-user thread tracking (process-local; resets on restart)
agent_user_threads: Dict[str, Dict[str, str]] = {}
agent_cache: Dict[str, Any] = {}
agent_cache_lock = Lock()
thread_store_lock = Lock()


async def _sdk_call(name: str, fn, *args, timeout: float = SDK_TIMEOUT_SECONDS, **kwargs):
    """Run a blocking Azure SDK call on a thread pool with a hard timeout."""
    started = time.perf_counter()
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(fn, *args, **kwargs),
            timeout=timeout,
        )
    except asyncio.TimeoutError as e:
        elapsed = time.perf_counter() - started
        logger.error(f"SDK timeout after {elapsed:.1f}s: {name}")
        raise HTTPException(status_code=504, detail=f"Upstream timeout during {name}") from e
    finally:
        elapsed = time.perf_counter() - started
        logger.info(f"SDK call {name} finished in {elapsed:.1f}s")


def _get_agent_cached(agent_id: str):
    with agent_cache_lock:
        if agent_id in agent_cache:
            return agent_cache[agent_id]
    agent = project_client.agents.get_agent(agent_id)
    with agent_cache_lock:
        agent_cache[agent_id] = agent
    return agent


def _get_or_create_thread(agent_id: str, user_id: Optional[str]):
    if not user_id:
        return project_client.agents.create_thread()

    with thread_store_lock:
        store = agent_user_threads.setdefault(agent_id, {})
        existing = store.get(user_id)

    if existing:
        try:
            return project_client.agents.get_thread(existing)
        except Exception:
            pass

    new_thread = project_client.agents.create_thread()
    with thread_store_lock:
        agent_user_threads.setdefault(agent_id, {})[user_id] = new_thread.id
    return new_thread


def _latest_assistant_message(thread_id: str) -> Optional[Dict[str, Any]]:
    """Return the most recent assistant text message from a thread."""
    try:
        messages = project_client.agents.list_messages(thread_id=thread_id)

        # Try direct iteration first (newest-first order)
        msg_list = []
        try:
            msg_list = list(messages)
        except TypeError:
            pass

        if msg_list:
            for msg_obj in msg_list:
                try:
                    d = msg_obj.as_dict() if hasattr(msg_obj, "as_dict") else dict(msg_obj)
                    role = d.get("role") or getattr(msg_obj, "role", None)
                    if role == "assistant":
                        content = d.get("content", [])
                        if isinstance(content, list):
                            for item in content:
                                if isinstance(item, dict) and item.get("type") == "text":
                                    text_val = item.get("text", {})
                                    value = (
                                        text_val.get("value", "")
                                        if isinstance(text_val, dict)
                                        else str(text_val)
                                    )
                                    if value:
                                        return {"text": {"value": value, "annotations": []}}
                except Exception as e:
                    logger.warning(f"Error reading message object: {e}")
                    continue

        # Fallback: text_messages property
        text_msgs = list(messages.text_messages) if messages.text_messages else []
        for tm in text_msgs:
            try:
                d = tm.as_dict()
                text_obj = d.get("text", {})
                value = (
                    text_obj.get("value", "")
                    if isinstance(text_obj, dict)
                    else str(text_obj)
                )
                if value and len(value.strip()) > 50:
                    annotations = (
                        text_obj.get("annotations", [])
                        if isinstance(text_obj, dict)
                        else []
                    )
                    return {"text": {"value": value, "annotations": annotations}}
            except Exception as e:
                logger.warning(f"Error reading text_message: {e}")
                continue

        logger.warning(f"No assistant message found in thread {thread_id}")
        return None
    except Exception as e:
        logger.error(f"Error fetching messages for thread {thread_id}: {e}")
        return None


# ─── Request / Response Models ──────────────────────────────────────────────

class ChatRequest(BaseModel):
    user_input: str
    user_id: Optional[str] = None


class RunStatusResponse(BaseModel):
    status: str
    run_id: str
    thread_id: str
    messages: Optional[List[Dict[str, Any]]] = None


# ─── Endpoints ──────────────────────────────────────────────────────────────

@app.get("/api/health")
async def health():
    return {"status": "ok", "agent_id": AGENT_ID}


@app.post("/api/chat/start")
async def start_chat(request: ChatRequest) -> Dict[str, str]:
    """
    Create a message and kick off a run. Returns immediately with
    thread_id and run_id so the client can poll /api/chat/status.
    """
    try:
        agent = await _sdk_call("get_agent", _get_agent_cached, AGENT_ID)
        thread = await _sdk_call(
            "get_or_create_thread", _get_or_create_thread, AGENT_ID, request.user_id
        )
        await _sdk_call(
            "create_message",
            project_client.agents.create_message,
            thread_id=thread.id,
            role="user",
            content=request.user_input,
        )
        run = await _sdk_call(
            "create_run",
            project_client.agents.create_run,
            thread_id=thread.id,
            agent_id=agent.id,
        )
        logger.info(f"Run started: thread={thread.id} run={run.id}")
        return {"thread_id": thread.id, "run_id": run.id, "status": run.status}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error starting chat: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/chat/status", response_model=RunStatusResponse)
async def chat_status(thread_id: str, run_id: str) -> RunStatusResponse:
    """
    Poll run status. Returns messages when status == 'completed'.
    """
    try:
        run = await _sdk_call(
            "get_run",
            project_client.agents.get_run,
            thread_id=thread_id,
            run_id=run_id,
        )

        response = RunStatusResponse(
            status=run.status,
            run_id=run_id,
            thread_id=thread_id,
            messages=None,
        )

        if run.status == "completed":
            latest = None
            for attempt in range(3):
                latest = await _sdk_call(
                    "list_messages", _latest_assistant_message, thread_id
                )
                if latest:
                    break
                if attempt < 2:
                    await asyncio.sleep(0.5)

            response.messages = [latest] if latest else []
            if not latest:
                logger.error(f"Run {run_id} completed but no assistant message found")

        return response
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error polling run status: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/api/threads/{thread_id}")
async def delete_thread(thread_id: str):
    """Clean up a thread on the server side."""
    try:
        await _sdk_call(
            "delete_thread",
            project_client.agents.delete_thread,
            thread_id,
        )
        return {"deleted": thread_id}
    except Exception as e:
        logger.warning(f"Could not delete thread {thread_id}: {e}")
        return {"deleted": thread_id, "warning": str(e)}


# ─── Serve Angular SPA (must come AFTER all /api routes) ─────────────────────
# When running on App Service the built Angular files are copied into ./static/
# by the build script. In local dev this folder won't exist and the API-only
# mode is used instead (the Angular dev server handles the frontend separately).

_static_dir = Path(__file__).parent / "static"
if _static_dir.is_dir():
    app.mount("/", StaticFiles(directory=str(_static_dir), html=True), name="spa")
