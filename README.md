# Northland Habitat AI

A ChatGPT/Gemini-style chat interface for Northland Habitat for Humanity, powered by Azure AI Projects.

## Project Structure

```
stewardshipChatBot/
├── backend/          # Node.js/Express API — talks to Azure AI
│   ├── server.js
│   ├── .env.example
│   └── package.json
├── frontend/         # Angular 17 chat UI
│   └── src/
│       ├── app/
│       │   ├── components/
│       │   │   ├── chat/      # Main chat view
│       │   │   └── sidebar/   # Conversation history sidebar
│       │   └── services/
│       │       └── chat.service.ts
│       └── environments/
└── package.json      # Root scripts (runs both together)
```

## Prerequisites

- Node.js 18+
- Azure CLI logged in (`az login`) — the backend uses `DefaultAzureCredential`
- Angular CLI (`npm install -g @angular/cli`)

## Setup

### 1. Configure the backend

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` if you need to change any values (the defaults already point to your agent).

### 2. Install dependencies

```bash
npm run install:all
```

### 3. Run both servers together

```bash
npm run dev
```

This starts:
- **Backend** on `http://localhost:3000`
- **Frontend** on `http://localhost:4200`

Open **http://localhost:4200** in your browser.

---

### Run separately

```bash
# Terminal 1 — backend
npm run backend:dev

# Terminal 2 — frontend
npm run frontend
```

## Azure Authentication

The backend uses `DefaultAzureCredential` from `@azure/identity`. Make sure you are authenticated with the Azure CLI before starting:

```bash
az login
```

## Features

- ChatGPT/Gemini-style dark interface
- Persistent conversation history (stored in localStorage)
- Sidebar with conversation list and date grouping
- Suggested prompts on the welcome screen
- Animated loading indicator while the AI responds
- Responsive layout (mobile-friendly)
- Markdown-style bold, italic, and inline code rendering in responses
# stewardship-AI
