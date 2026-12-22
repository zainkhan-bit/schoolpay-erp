/**
 * Local stand-in for JazzCash's sandbox: hosted page, status inquiry, refunds and server-to-server notifications.
 * It checks and signs messages with its own code, written from JazzCash's published rules, so the app is tested against
 * the protocol and not against itself. It moves no money and only listens on this machine.
 *
 *   npm run payments:simulator -- --env 1 2     print the settings for schools 1 and 2, to paste into .env.local
 *   npm run payments:simulator                  start it (reads PAYMENT_WALLET_MERCHANTS from .env.local)
 */
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.PAYMENTS_SIMULATOR_PORT ?? 3199), ORIGIN = `http://localhost:${PORT}`;
/** School IDs the browser tests use for the schools they create. */
const TEST_SCHOOLS = Array.from({ length: 60 }, (_, i) => 990001 + i);

const args = process.argv.slice(2);
if (args[0] === "--env") {
  const ids = args.slice(1).map(Number).filter((n) => n > 0);
  const merchants = Object.fromEntries((ids.length ? ids : TEST_SCHOOLS).map((id) => [id, { JazzCash: {
    // Test schools ending in an even number have no MPIN, so their refunds follow the manual route.
    sandbox: true, merchant: `SIM${id}`, password: `sim-pass-${id}`, salt: `sim-salt-${id}`, ...(ids.length || id % 2 ? { mpin: "1234" } : {}), methods: ["MWALLET", "MPAY"], baseUrl: ORIGIN,
  } }]));
  console.log(`PAYMENTS_SANDBOX=1\nPAYMENTS_SIMULATOR_ORIGIN=${ORIGIN}\nPAYMENT_WALLET_MERCHANTS='${JSON.stringify(merchants)}'`);
  process.exit(0);
}

const accounts = new Map(Object.values(JSON.parse(process.env.PAYMENT_WALLET_MERCHANTS || "{}")).map((s) => s.JazzCash).filter((c) => c?.baseUrl).map((c) => [c.merchant, c]));
if (!accounts.size) {
  console.error("No simulator merchants in PAYMENT_WALLET_MERCHANTS. Run with --env first and paste the output into .env.local.");
  process.exit(1);
}

const mac = (fields, salt) => {
  let message = salt;
  for (const [key, value] of Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1))) if (/^(pp|ppmpf)_/.test(key) && key !== "pp_SecureHash" && value !== "" && value != null) message += `&${value}`;
  return createHmac("sha256", salt).update(message).digest("hex").toUpperCase();
};
const signed = (fields, account) => ({ ...fields, pp_SecureHash: mac(fields, account.salt) });
const genuine = (fields, account) => account && fields.pp_Password === account.password && String(fields.pp_SecureHash).toUpperCase() === mac(fields, account.salt);

/** reference -> order. `code` and `status` are what the inquiry reports; tests may override any field. */
const orders = new Map();
/** Merchants whose inquiry and refund calls are switched off, to rehearse an outage. */
const down = new Set();
let rrn = Date.now() % 1e10;
const MESSAGES = { "000": "Thank you for Using JazzCash, your transaction was successful.", "121": "Transaction has been marked confirmed by Merchant.", "157": "Transaction is pending.", "999": "Sorry! Your transaction was not successful.", "112": "Transaction has been cancelled." };

const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<body style="font:16px system-ui;max-width:420px;margin:40px auto;padding:0 16px"><p style="background:#fff3cd;padding:8px;border-radius:8px">JazzCash simulator. No money moves.</p><h1 style="font-size:22px">${title}</h1>${body}</body></html>`;
const safe = (v) => String(v).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function finish(order, outcome) {
  const [code, status] = { paid: ["121", "Completed"], failed: ["999", "Failed"], cancelled: ["112", "Failed"], pending: ["157", "Pending"] }[outcome];
  Object.assign(order, { code, status, rrn: order.rrn ?? String(++rrn).padStart(12, "0") });
}
/** What the browser carries back, or what the notification says. Notifications leave the amount out, as JazzCash's do. */
function message(order, ipn, extra = {}) {
  const code = order.code === "121" ? "000" : order.code;
  return signed({
    pp_Version: "1.1", pp_TxnType: order.type, pp_Language: "EN", pp_MerchantID: order.merchant, ...(ipn ? {} : { pp_Amount: order.amount }), pp_TxnRefNo: order.reference, pp_TxnCurrency: "PKR",
    pp_BillReference: order.bill, pp_ResponseCode: ipn && order.code === "121" ? "121" : code, pp_ResponseMessage: MESSAGES[code] ?? "Transaction update", pp_RetreivalReferenceNo: order.rrn, pp_TxnDateTime: order.at, ...extra,
  }, accounts.get(order.merchant));
}
async function notify(order, extra) {
  const res = await fetch(order.returnUrl.replace("/payments/return/", "/payments/ipn/"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message(order, true, extra)) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const routes = {
  /** The hosted page. */
  "/CustomerPortal/transactionmanagement/merchantform": (f) => {
    const account = accounts.get(f.pp_MerchantID);
    if (!genuine(f, account)) return [400, page("Payment can’t be opened", "<p>The merchant details or secure hash are wrong (code 115).</p>")];
    const known = orders.get(f.pp_TxnRefNo);
    if (known && known.status !== "Pending") return [400, page("Already used", "<p>This transaction reference was already used (code 110).</p>")];
    const order = known ?? { reference: f.pp_TxnRefNo, merchant: f.pp_MerchantID, amount: f.pp_Amount, type: f.pp_TxnType, bill: f.pp_BillReference, at: f.pp_TxnDateTime, returnUrl: f.pp_ReturnURL, code: "157", status: "Pending", refunded: 0 };
    orders.set(order.reference, order);
    const button = (act, label) => `<button name="act" value="${act}" style="display:block;width:100%;padding:12px;margin:8px 0">${label}</button>`;
    return [200, page(`Pay PKR ${(order.amount / 100).toLocaleString("en")}`, `<p>Order ${safe(order.reference)} · ${safe(order.type)}</p><form method="post" action="/sim/act"><input type="hidden" name="reference" value="${safe(order.reference)}">
      ${button("paid", "Pay now")}${button("failed", "Decline the payment")}${button("cancelled", "Cancel")}${button("pending", "Return while still pending")}${button("closed", "Pay, then close the browser")}</form>`)];
  },
  "/sim/act": async (f) => {
    const order = orders.get(f.reference);
    if (!order) return [404, page("Unknown order", "")];
    finish(order, f.act === "closed" ? "paid" : f.act);
    if (f.act === "closed") {
      setTimeout(() => notify(order).catch(() => {}), 300);
      return [200, page("Payment complete", "<p>You can close this page.</p>")];
    }
    const fields = Object.entries(message(order, false)).map(([k, v]) => `<input type="hidden" name="${k}" value="${safe(v)}">`).join("");
    return [200, page("Returning to the school", `<form id="back" method="post" action="${safe(order.returnUrl)}">${fields}<button>Continue</button></form><script>document.getElementById("back").submit()</script>`)];
  },
  "/api/v2/rest/payments/status/inquiry": (f) => {
    const account = accounts.get(f.pp_MerchantID);
    if (down.has(f.pp_MerchantID)) return [503, { error: "down" }];
    if (!genuine(f, account)) return [200, { pp_ResponseCode: account ? "115" : "101", pp_ResponseMessage: "Invalid merchant credentials" }];
    const o = orders.get(f.pp_TxnRefNo);
    if (!o || o.merchant !== f.pp_MerchantID) return [200, signed({ pp_ResponseCode: "000", pp_ResponseMessage: "The requested operation has been performed successfully.", pp_PaymentResponseCode: "999", pp_Status: "" }, account)];
    return [200, signed({
      pp_ResponseCode: "000", pp_ResponseMessage: "The requested operation has been performed successfully.", pp_PaymentResponseCode: o.code, pp_PaymentResponseMessage: MESSAGES[o.code] ?? "Transaction update",
      pp_Status: o.status, pp_TxnRefNo: o.reference, pp_MerchantID: o.reportMerchant ?? o.merchant, pp_TxnCurrency: o.currency ?? "PKR", pp_TxnType: o.type, pp_RetreivalReferenceNo: o.status === "Pending" ? "" : o.rrn,
      ...(o.hideAmount ? {} : { pp_Amount: o.reportAmount ?? o.amount }), pp_SettlementDate: o.settled ?? "",
    }, account)];
  },
  /** Test controls: change what the provider will say, or send a notification now. */
  "/sim/order": (f) => {
    const order = orders.get(f.reference);
    if (!order) return [404, {}];
    if (f.outcome) finish(order, f.outcome);
    Object.assign(order, f.set ?? {});
    return [200, order];
  },
  "/sim/notify": async (f) => orders.has(f.reference) ? [200, await notify(orders.get(f.reference), f.extra)] : [404, {}],
  "/sim/down": (f) => { if (f.on) down.add(f.merchant); else down.delete(f.merchant); return [200, {}]; },
};
const refund = (wallet) => (f) => {
  const account = accounts.get(f.pp_MerchantID), order = orders.get(f.pp_TxnRefNo);
  if (down.has(f.pp_MerchantID)) return [503, { error: "down" }];
  const [code, text] = !genuine(f, account) ? ["115", "Invalid secure hash"] : f.pp_MerchantMPIN !== account.mpin ? ["462", "Invalid MPIN"] : !order ? ["109", "Transaction not found"]
    : order.refunded + Number(f.pp_Amount) > Number(order.amount) ? ["132", "Refund amount is more than the payment"] : ["000", "Refund successful"];
  if (code === "000") order.refunded += Number(f.pp_Amount);
  return [200, wallet && account ? signed({ pp_ResponseCode: code, pp_ResponseMessage: text, pp_RetreivalReferenceNo: String(++rrn) }, account) : { responseCode: code, responseMessage: text }];
};
routes["/api/v1/rest/payments/m-wallet/refund"] = refund(true);
routes["/api/v1/rest/payments/mpgs/v2.0/authorize/refund"] = refund(false);

createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) if ((body += chunk).length > 50_000) return res.destroy();
  try {
    const route = req.method === "POST" && routes[req.url.replace(/\/$/, "")];
    const [status, out] = !route ? [req.url === "/" ? 200 : 404, page("JazzCash simulator", `<p>Running for ${accounts.size} merchant account(s).</p>`)]
      : await route((req.headers["content-type"] ?? "").includes("json") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body)));
    res.writeHead(status, { "content-type": typeof out === "string" ? "text/html; charset=utf-8" : "application/json" }).end(typeof out === "string" ? out : JSON.stringify(out));
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(PORT, "localhost", () => console.log(`JazzCash simulator on ${ORIGIN} for ${accounts.size} merchant account(s)`));
