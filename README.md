# Cairn

A personal progress tracker for big long-term goals. Split a goal into projects, sub-projects and tasks, and watch progress fill up like a game bar. Closed tasks earn points you spend on rewards you set for yourself.

## Who it's for

People chasing multi-month goals — a career switch, a certification, a training plan — who want a bird's-eye view of how far they've come, not just a to-do list.

Tree with progress bars · Graph view · Kanban per milestone · Materials per goal · Points and rewards

![Task tree with progress bars](docs/screenshots/list.png)

![Graph view](docs/screenshots/graph.png)

![Kanban board](docs/screenshots/kanban.png)

## Quick start

```bash
git clone https://github.com/Tiffea/cairn.git && cd cairn
cp .env.example .env
docker compose up -d --build
```

Opens at `http://127.0.0.1:8000`. The database is backed up automatically (daily by default).

> **Cairn has no login.** Don't expose it to the internet: set `CAIRN_BIND` in `.env` to your Tailscale IP so only your own devices can reach it.

## On your phone

Open Cairn in the phone browser and add it to the home screen (Safari: Share → Add to Home Screen; Chrome: menu → Install app). It opens full screen with the Cairn icon. Android's "Install app" and the offline copy need HTTPS — over Tailscale run `tailscale serve --bg http://<CAIRN_BIND>:8000` on the Cairn host (the same address as `CAIRN_BIND` in `.env`) and open the `https://<machine>.<tailnet>.ts.net` address.

## Working with AI (MCP)

Cairn includes an MCP server, so Claude can read your progress and add, update, move and close tasks.

The best way to start is together with AI: describe your goal and let Claude build the first task tree with you. Breaking a big goal into concrete steps is the hardest part, and it goes much faster in a conversation.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-mcp.txt
claude mcp add cairn --transport stdio --scope user \
  -e CAIRN_API=http://<cairn-host>:8000 \
  -- "$PWD/.venv/bin/python" "$PWD/mcp_server.py"
```

## Keyboard shortcuts

`N` new task · `/` or `⌘K` search · `L` list · `G` graph · `K` kanban · `A` activity · `M` materials · `S` settings · `T` light/dark · `[` sidebar

## License

[MIT](LICENSE)
