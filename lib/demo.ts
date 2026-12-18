import type { AgentId, Finding } from "./types";

export const SAMPLE_DIFF = `diff --git a/src/api/orders.ts b/src/api/orders.ts
index 3f2a1b0..9c4d7e2 100644
--- a/src/api/orders.ts
+++ b/src/api/orders.ts
@@ -1,12 +1,48 @@
 import { db } from "../db";
 import { stripe } from "../stripe";
+import { exec } from "child_process";
+
+const ADMIN_TOKEN = "admin-secret-do-not-share-123";
 
-export async function getOrder(req, res) {
-  const order = await db.orders.findById(req.params.id);
-  res.json(order);
-}
+export async function getOrder(req, res) {
+  const rows = await db.query(
+    "SELECT * FROM orders WHERE id = '" + req.params.id + "'"
+  );
+  res.json(rows[0]);
+}
+
+export async function listOrdersWithItems(req, res) {
+  const orders = await db.query("SELECT * FROM orders");
+  for (const order of orders) {
+    order.items = await db.query(
+      "SELECT * FROM order_items WHERE order_id = " + order.id
+    );
+    order.customer = await db.query(
+      "SELECT * FROM customers WHERE id = " + order.customer_id
+    );
+  }
+  res.json(orders);
+}
+
+export async function applyDiscount(req, res) {
+  const { total, percent } = req.body;
+  const discounted = total - total * (percent / 100);
+  for (let i = 0; i <= req.body.items.length; i++) {
+    await db.items.update(req.body.items[i].id, { discounted: true });
+  }
+  res.json({ total: discounted });
+}
+
+export async function exportInvoice(req, res) {
+  exec("pdfgen --order " + req.query.id + " > /tmp/invoice.pdf");
+  res.sendFile("/tmp/invoices/" + req.query.name);
+}
+
+export async function stripeWebhook(req, res) {
+  const event = req.body;
+  if (event.type === "payment_intent.succeeded") {
+    await db.orders.markPaid(event.data.object.metadata.orderId);
+  }
+  res.sendStatus(200);
+}
`;

interface DemoAgent {
  findings: Finding[];
  /** Simulated latency in ms */
  latency: number;
  promptTokens: number;
  completionTokens: number;
}

export const DEMO: Record<AgentId, DemoAgent> = {
  security: {
    latency: 1900,
    promptTokens: 1120,
    completionTokens: 410,
    findings: [
      {
        title: "SQL injection via string concatenation in getOrder",
        severity: "critical",
        file: "src/api/orders.ts",
        line: 11,
        evidence: "\"SELECT * FROM orders WHERE id = '\" + req.params.id",
        confidence: 0.9,
        description:
          "req.params.id is concatenated straight into the SQL string, so a request like /orders/1' OR '1'='1 returns every order and enables data extraction or modification.",
        fix: 'Use a parameterized query: db.query("SELECT * FROM orders WHERE id = $1", [req.params.id]).',
      },
      {
        title: "Hardcoded admin secret in source",
        severity: "critical",
        file: "src/api/orders.ts",
        line: 5,
        evidence: "const ADMIN_TOKEN = \"admin-secret-do-not-share-123\";",
        confidence: 0.9,
        description:
          "ADMIN_TOKEN is a secret committed to source control. Anyone with repo access, or any leaked build, can use it; it must be treated as compromised.",
        fix: "Rotate the secret now, then read it from process.env.ADMIN_TOKEN and add secret scanning to CI.",
      },
      {
        title: "Command injection in exportInvoice",
        severity: "critical",
        file: "src/api/orders.ts",
        line: 41,
        evidence: "exec(\"pdfgen --order \" + req.query.id",
        confidence: 0.9,
        description:
          "req.query.id is concatenated into a shell command passed to exec(), allowing arbitrary command execution on the server.",
        fix: 'Use execFile("pdfgen", ["--order", String(id)]) after validating id is numeric.',
      },
      {
        title: "Path traversal in invoice download",
        severity: "high",
        file: "src/api/orders.ts",
        line: 42,
        evidence: "res.sendFile(\"/tmp/invoices/\" + req.query.name)",
        confidence: 0.9,
        description:
          "req.query.name is appended to a directory path unchecked, so ../../etc/passwd style input can read arbitrary files.",
        fix: "Resolve with path.basename(name) and verify the result stays under the invoices directory.",
      },
      {
        title: "Stripe webhook accepts unsigned events",
        severity: "high",
        file: "src/api/orders.ts",
        line: 47,
        evidence: "const event = req.body;",
        confidence: 0.9,
        description:
          "The handler trusts req.body without verifying the Stripe-Signature header, so anyone can POST a fake payment_intent.succeeded and mark orders paid.",
        fix: "Use stripe.webhooks.constructEvent(rawBody, signature, endpointSecret) and reject on failure.",
      },
    ],
  },
  performance: {
    latency: 2600,
    promptTokens: 1120,
    completionTokens: 360,
    findings: [
      {
        title: "Connection pool is never closed",
        severity: "high",
        file: "src/db/pool.ts",
        line: 14,
        evidence: "pool.connect()",
        confidence: 0.9,
        description: "Hallucinated: this file is not part of the diff, so the guardrail drops it.",
        fix: "n/a",
      },
      {
        title: "N+1 queries in listOrdersWithItems",
        severity: "high",
        file: "src/api/orders.ts",
        line: 20,
        evidence: "order.items = await db.query(",
        confidence: 0.9,
        description:
          "Two extra queries run per order inside a sequential loop. 1,000 orders means 2,001 round trips with awaits in series.",
        fix: "Fetch items and customers with one query each using WHERE order_id = ANY($1), then group in memory, or use a JOIN.",
      },
      {
        title: "Unbounded SELECT * on orders",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 18,
        evidence: "const orders = await db.query(\"SELECT * FROM orders\");",
        confidence: 0.9,
        description:
          "The orders query has no LIMIT or pagination, so response size and memory grow with the table.",
        fix: "Add LIMIT/OFFSET or cursor pagination and select only the needed columns.",
      },
      {
        title: "Sequential awaited updates in applyDiscount",
        severity: "low",
        file: "src/api/orders.ts",
        line: 31,
        evidence: "await db.items.update(req.body.items[i].id",
        confidence: 0.9,
        description: "Each item update waits for the previous one; large carts will be slow.",
        fix: "Do a single batched UPDATE ... WHERE id = ANY($1).",
      },
    ],
  },
  correctness: {
    latency: 3100,
    promptTokens: 1120,
    completionTokens: 450,
    findings: [
      {
        title: "Off-by-one loop crashes on the last iteration",
        severity: "high",
        file: "src/api/orders.ts",
        line: 31,
        evidence: "for (let i = 0; i <= req.body.items.length; i++)",
        confidence: 0.9,
        description:
          "The loop uses i <= length, so the final iteration reads items[length] which is undefined and throws a TypeError on .id.",
        fix: "Change the condition to i < req.body.items.length.",
      },
      {
        title: "Discount percent and total are not validated",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 30,
        evidence: "const discounted = total - total * (percent / 100);",
        confidence: 0.9,
        description:
          "Negative or >100 percent, or non-numeric total, produces negative or NaN totals that are returned as valid.",
        fix: "Validate 0 <= percent <= 100 and total is a finite number, returning 400 otherwise.",
      },
      {
        title: "getOrder returns undefined body for unknown ids",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 14,
        evidence: "res.json(rows[0]);",
        confidence: 0.9,
        description:
          "rows[0] is undefined when no order matches, so the client gets an empty 200 instead of a 404. The refactor dropped findById semantics.",
        fix: "Return res.status(404).json({ error: 'not found' }) when rows is empty.",
      },
      {
        title: "SQL injection via string concatenation in getOrder",
        severity: "high",
        file: "src/api/orders.ts",
        line: 11,
        evidence: "\"SELECT * FROM orders WHERE id = '\" + req.params.id",
        confidence: 0.9,
        description:
          "req.params.id is concatenated straight into the SQL string, so a crafted id changes the query. Behaviour no longer matches the previous findById call.",
        fix: "Use a parameterized query or restore db.orders.findById(id).",
      },
      {
        title: "Shell command result is never awaited",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 41,
        evidence: "exec(\"pdfgen --order \"",
        confidence: 0.9,
        description:
          "exec() is asynchronous, but sendFile runs immediately, so the PDF may not exist yet when it is served.",
        fix: "Promisify execFile and await it before responding.",
      },
    ],
  },
  tests: {
    latency: 1500,
    promptTokens: 1120,
    completionTokens: 280,
    findings: [
      {
        title: "Maybe consider a cache",
        severity: "low",
        file: "src/api/orders.ts",
        line: 18,
        confidence: 0.2,
        description: "Low-confidence speculation, dropped by the guardrail.",
        fix: "n/a",
      },
      {
        title: "No tests for the new discount logic",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 29,
        evidence: "const discounted = total - total * (percent / 100);",
        confidence: 0.9,
        description:
          "applyDiscount has arithmetic and loop edge cases (empty items, 0%, 100%, invalid input) with no test coverage in this change.",
        fix: "Add table-driven tests for 0, 50, 100 and invalid percent plus an empty and single-item cart.",
      },
      {
        title: "Webhook handler has no signature or replay tests",
        severity: "medium",
        file: "src/api/orders.ts",
        line: 47,
        evidence: "await db.orders.markPaid(event.data.object.metadata.orderId);",
        confidence: 0.9,
        description:
          "Payment-affecting code is added without tests for invalid signatures, duplicate delivery, or unknown event types.",
        fix: "Add tests that send a forged event and a duplicated valid event and assert orders are not double-marked paid.",
      },
      {
        title: "No regression test for SQL injection in getOrder",
        severity: "low",
        file: "src/api/orders.ts",
        line: 11,
        evidence: "\"SELECT * FROM orders WHERE id = '\" + req.params.id",
        confidence: 0.9,
        description: "No test sends a quote-containing id to getOrder to lock in the SQL injection fix via parameterized query.",
        fix: "Add a test calling getOrder with id \"1' OR '1'='1\" and assert it returns 404.",
      },
    ],
  },
};
