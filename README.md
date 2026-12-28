# ZYRO CORPORATION — MCP Server

A separate remote MCP server for the existing Supabase project. It uses Streamable HTTP at `/mcp`.

## Included tools

- `list_departments`
- `list_employees`
- `add_employee`
- `list_tasks`
- `create_task`
- `update_task_status`
- `get_financial_report` (read-only)

There are deliberately no employee-delete or finance-write tools in this first version.

## Important security notes

1. `SUPABASE_SECRET_KEY` is a server-only secret. Never put it in the browser, Netlify HTML, GitHub, or a message.
2. `MCP_BEARER_TOKEN` protects the MCP endpoint. Keep it private and share it only with a trusted MCP client configuration.
3. The server uses a Supabase secret key, which bypasses Row Level Security. Therefore the MCP bearer token is the gate to every operation. Rotate it immediately if exposed.
4. The first version avoids deleting employees and changing financial transactions.
5. Do not deploy with placeholder environment values.

## Local run

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
# Fill .env locally with your Supabase URL, server secret key, and a long random MCP bearer token.
npm start
```

Health check: `GET http://localhost:3000/health`

MCP endpoint: `https://YOUR-HOST/mcp`

The `/mcp` endpoint requires:
`Authorization: Bearer YOUR_MCP_BEARER_TOKEN`

## Deploy to Render

1. Put this folder in a private GitHub repository.
2. In Render, create a new **Web Service** from that repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables in Render:
   - `SUPABASE_URL` = `https://YOUR_PROJECT_REF.supabase.co`
   - `SUPABASE_SECRET_KEY` = your Supabase **Secret key** (`sb_secret_...`) or legacy `service_role` key
   - `MCP_BEARER_TOKEN` = a long random secret generated for this server
6. Deploy. Confirm `https://YOUR-RENDER-SERVICE.onrender.com/health` returns `{"ok":true,...}`.
7. The MCP URL is `https://YOUR-RENDER-SERVICE.onrender.com/mcp`.

Do not paste either secret into chat. Enter them only in Render's environment-variable settings.

## Database assumptions

This server expects the existing tables and columns:

- `departments(id, name, planned_headcount, created_at)`
- `employees(id, full_name, job_title, department_id, status, salary, created_at)`
- `tasks(id, title, description, department_id, assigned_to, status, due_date, created_at)`
- `finance_transactions(id, title, amount, transaction_type, notes, created_at)`

It intentionally does not read the `salary` column.
