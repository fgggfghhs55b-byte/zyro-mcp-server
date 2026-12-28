import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const required = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "MCP_BEARER_TOKEN"];
for (const name of required) {
  if (!process.env[name] || process.env[name].includes("PASTE_") || process.env[name].includes("REPLACE_")) {
    throw new Error(`Missing or placeholder environment variable: ${name}`);
  }
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } }
);

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }));

app.get("/", (_req, res) => {
  res.json({
    name: "ZYRO CORPORATION MCP",
    status: "online",
    endpoint: "/mcp",
    note: "Use an MCP-compatible client with the configured bearer token."
  });
});

app.get("/health", (_req, res) => res.status(200).json({ ok: true, service: "zyro-mcp-server" }));

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireMcpToken(req, res, next) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\\s+(.+)$/i);
  if (!match || !safeEqual(match[1], process.env.MCP_BEARER_TOKEN)) {
    return res.status(401).json({ error: "Unauthorized: valid MCP bearer token required." });
  }
  next();
}

function ok(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}
function fail(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}
async function runQuery(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
function wrap(handler) {
  return async (args) => {
    try {
      return ok(await handler(args));
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Unexpected server error");
    }
  };
}

function createZyroMcpServer() {
  const server = new McpServer(
    { name: "zyro-corporation", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  server.tool(
    "list_departments",
    "Read the departments registered in ZYRO CORPORATION.",
    {},
    wrap(async () => runQuery(
      supabase.from("departments")
        .select("id,name,planned_headcount,created_at")
        .order("name", { ascending: true })
    ))
  );

  server.tool(
    "list_employees",
    "Read employees. Salary and other sensitive financial fields are intentionally excluded.",
    {
      department_id: z.string().uuid().optional().describe("Optional department UUID filter")
    },
    wrap(async ({ department_id }) => {
      let query = supabase.from("employees")
        .select("id,full_name,job_title,department_id,status,created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (department_id) query = query.eq("department_id", department_id);
      return runQuery(query);
    })
  );

  server.tool(
    "add_employee",
    "Create an employee record. Does not set salary or delete existing records.",
    {
      full_name: z.string().trim().min(2).max(120),
      job_title: z.string().trim().min(2).max(120),
      department_id: z.string().uuid()
    },
    wrap(async ({ full_name, job_title, department_id }) => {
      const inserted = await runQuery(
        supabase.from("employees")
          .insert({ full_name, job_title, department_id, status: "active" })
          .select("id,full_name,job_title,department_id,status,created_at")
          .single()
      );
      return { message: "Employee created", employee: inserted };
    })
  );

  server.tool(
    "list_tasks",
    "Read company tasks with optional department and status filters.",
    {
      department_id: z.string().uuid().optional(),
      status: z.string().trim().min(1).max(40).optional()
    },
    wrap(async ({ department_id, status }) => {
      let query = supabase.from("tasks")
        .select("id,title,description,department_id,assigned_to,status,due_date,created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (department_id) query = query.eq("department_id", department_id);
      if (status) query = query.eq("status", status);
      return runQuery(query);
    })
  );

  server.tool(
    "create_task",
    "Create a task for a department. Does not delete or overwrite existing tasks.",
    {
      title: z.string().trim().min(2).max(180),
      description: z.string().trim().max(2000).optional(),
      department_id: z.string().uuid(),
      assigned_to: z.string().uuid().optional(),
      due_date: z.string().date().optional()
    },
    wrap(async ({ title, description, department_id, assigned_to, due_date }) => {
      const row = {
        title,
        description: description || null,
        department_id,
        assigned_to: assigned_to || null,
        due_date: due_date || null,
        status: "open"
      };
      const inserted = await runQuery(
        supabase.from("tasks")
          .insert(row)
          .select("id,title,description,department_id,assigned_to,status,due_date,created_at")
          .single()
      );
      return { message: "Task created", task: inserted };
    })
  );

  server.tool(
    "update_task_status",
    "Update the status of an existing task. This tool cannot delete tasks.",
    {
      task_id: z.string().uuid(),
      status: z.string().trim().min(1).max(40)
    },
    wrap(async ({ task_id, status }) => {
      const updated = await runQuery(
        supabase.from("tasks")
          .update({ status })
          .eq("id", task_id)
          .select("id,title,status,department_id,assigned_to,due_date")
          .single()
      );
      return { message: "Task status updated", task: updated };
    })
  );

  server.tool(
    "get_financial_report",
    "Read-only financial summary. No financial transactions can be created, edited, or deleted through MCP.",
    {},
    wrap(async () => {
      const rows = await runQuery(
        supabase.from("finance_transactions")
          .select("id,title,amount,transaction_type,notes,created_at")
          .order("created_at", { ascending: false })
          .limit(200)
      );
      const totalsByType = {};
      for (const row of rows || []) {
        const type = String(row.transaction_type ?? "unspecified");
        totalsByType[type] = (totalsByType[type] || 0) + Number(row.amount || 0);
      }
      return {
        mode: "read_only",
        transactions_returned: (rows || []).length,
        totals_by_transaction_type: totalsByType,
        recent_transactions: rows || []
      };
    })
  );

  return server;
}

app.all("/mcp", requireMcpToken, async (req, res) => {
  const server = createZyroMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request failed:", error);
    if (!res.headersSent) res.status(500).json({ error: "MCP request failed" });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`ZYRO MCP server listening on port ${port}`);
});
