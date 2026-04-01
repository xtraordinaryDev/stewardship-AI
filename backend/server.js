import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { AIProjectsClient } from "@azure/ai-projects";
import { AzureCliCredential } from "@azure/identity";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const CONNECTION_STRING =
  process.env.AZURE_CONNECTION_STRING ||
  "eastus2.api.azureml.ms;f00077ae-f9ac-43a7-8c5f-d3cf3c2fa1b3;rg-LJE-Admin-3003_ai;xthurman-5065";
const AGENT_ID =
  process.env.AZURE_AGENT_ID || "asst_1hwnL3HHohq44FgH8gBK2BEV";

app.use(cors());
app.use(express.json());

let client;
let agent;

async function initClient() {
  client = AIProjectsClient.fromConnectionString(
    CONNECTION_STRING,
    new AzureCliCredential()
  );
  agent = await client.agents.getAgent(AGENT_ID);
  console.log(`Connected to agent: ${agent.name}`);
}

// Create a new conversation thread
app.post("/api/threads", async (req, res) => {
  try {
    const thread = await client.agents.createThread();
    res.json({ threadId: thread.id });
  } catch (err) {
    console.error("Error creating thread:", err);
    res.status(500).json({ error: err.message });
  }
});

// Send a message and get a response
app.post("/api/threads/:threadId/chat", async (req, res) => {
  const { threadId } = req.params;
  const { message } = req.body;

  if (!message || !message.trim()) {
    return res.status(400).json({ error: "Message is required" });
  }

  try {
    await client.agents.createMessage(threadId, {
      role: "user",
      content: message,
    });

    let run = await client.agents.createRun(threadId, agent.id);

    while (run.status === "queued" || run.status === "in_progress") {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      run = await client.agents.getRun(threadId, run.id);
    }

    if (run.status !== "completed") {
      return res
        .status(500)
        .json({ error: `Run ended with status: ${run.status}` });
    }

    const messagesResponse = await client.agents.listMessages(threadId);
    const latestAssistantMessage = messagesResponse.data.find(
      (m) => m.role === "assistant"
    );

    if (!latestAssistantMessage) {
      return res.status(500).json({ error: "No assistant response found" });
    }

    const textContent = latestAssistantMessage.content.find(
      (c) => c.type === "text"
    );
    const responseText = textContent ? textContent.text.value : "";

    res.json({
      message: responseText,
      messageId: latestAssistantMessage.id,
      createdAt: latestAssistantMessage.createdAt,
    });
  } catch (err) {
    console.error("Error in chat:", err);
    res.status(500).json({ error: err.message });
  }
});

// Get all messages in a thread
app.get("/api/threads/:threadId/messages", async (req, res) => {
  const { threadId } = req.params;
  try {
    const messagesResponse = await client.agents.listMessages(threadId);
    const messages = messagesResponse.data
      .reverse()
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content
          .filter((c) => c.type === "text")
          .map((c) => c.text.value)
          .join(""),
        createdAt: m.createdAt,
      }));
    res.json({ messages });
  } catch (err) {
    console.error("Error fetching messages:", err);
    res.status(500).json({ error: err.message });
  }
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", agent: agent?.name || "not connected" });
});

initClient()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Northland Habitat AI backend running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize Azure AI client:", err);
    process.exit(1);
  });
