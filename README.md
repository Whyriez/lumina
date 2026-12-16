# Lumina

A fast, minimalist local web chat client for conversing with and testing AI models connected to **9Router** or any OpenAI-compatible API endpoint—right in your browser.

## Key Features

- **Automatic Model Discovery & Grouping**: Fetches models and combos from `GET /v1/models`, groups them by provider, lets you star **Favorites**, and supports custom model/combo IDs.
- **Zero-CORS Local Proxy**: Routes requests through a built-in Node.js proxy (`proxy-handler.mjs`), eliminating browser CORS issues.
- **60fps Streaming & Telemetry**: Smooth `requestAnimationFrame`-coalesced SSE streaming with a **Stop** button, non-streaming fallback, collapsible **Thinking process** blocks, responding model label, TTFT, total duration, token count, and `tok/s`.
- **Multimodal & Code Attachments**: Attach images (`Ctrl+V` paste, drag & drop, or `+` button, auto-resized client-side) and text/code files (up to 300 KB) with inline lightbox and expandable file previews.
- **1-Click Model Comparison & Turn Controls**: Copy, Edit & Resend, Regenerate, or **Switch model** directly on any assistant turn to test the same prompt across different models.
- **Time-Grouped History & Exports**: Conversations saved locally in `localStorage` with **Pinned**, **Today**, **Yesterday**, **Last 7 Days**, and **Older** grouping, search (`Ctrl+K`), Dark/Light themes, JSON backup export, and active chat **Markdown (`.md`)** export.

## Default API Configuration (9Router Compatible)

- **Base URL**: `http://localhost:20128/v1` (configurable in **Settings** or via `NINEROUTER_URL`)
- **API Key**: `9router` (optional, configurable in **Settings** or via `NINEROUTER_API_KEY`)

## Getting Started

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Development mode** (runs Vite UI + local proxy on port `3456`):
   ```bash
   npm run dev
   ```
   Open `http://127.0.0.1:3456` in your browser.

3. **Production mode**:
   ```bash
   npm run build
   npm start
   ```
   Open `http://127.0.0.1:3456` (you can customize the port with `PORT=4000 npm start`).

## Keyboard Shortcuts

- `Ctrl/Cmd + K` — Focus chat search
- `Ctrl/Cmd + B` — Toggle sidebar
- `Ctrl/Cmd + Shift + O` — Start a new chat
- `Ctrl/Cmd + ,` — Open Settings
