// محراب — دالة توقيع روابط Backblaze B2 (واجهة S3)
// تعطي المتصفح روابط رفع/تنزيل مؤقتة لملفات المستخدم فقط، دون كشف مفاتيح B2
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { crypto as stdCrypto } from "jsr:@std/crypto@1";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const KEY_ID = Deno.env.get("B2_KEY_ID") ?? "";
const APP_KEY = Deno.env.get("B2_APP_KEY") ?? "";
const BUCKET = Deno.env.get("B2_BUCKET") || "mihrab-omar34343";
let ENDPOINT = (Deno.env.get("B2_ENDPOINT") || "s3.us-east-005.backblazeb2.com").trim().replace(/\/+$/, "");
if (ENDPOINT && !ENDPOINT.startsWith("http")) ENDPOINT = "https://" + ENDPOINT;
const REGION = ENDPOINT.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/)?.[1] ?? "us-east-1";
const configured = !!(KEY_ID && APP_KEY && BUCKET && ENDPOINT);
const aws = configured ? new AwsClient({ accessKeyId: KEY_ID, secretAccessKey: APP_KEY, service: "s3", region: REGION }) : null;

const objUrl = (path: string) => `${ENDPOINT}/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;

async function presign(method: "PUT" | "GET", path: string, expires: number) {
  const u = new URL(objUrl(path));
  u.searchParams.set("X-Amz-Expires", String(expires));
  const signed = await aws!.sign(u.toString(), { method, aws: { signQuery: true } });
  return signed.url;
}

const CORS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <CORSRule>
    <AllowedOrigin>*</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader><ExposeHeader>Content-Length</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data: { user }, error } = await sb.auth.getUser(token);
    if (error || !user) return json({ error: "انتهت الجلسة — سجّل الدخول من جديد" }, 401);

    const body = await req.json().catch(() => ({}));
    const op = body.op as string;
    if (op === "status") return json({ configured, bucket: BUCKET, region: REGION });
    if (!configured) return json({ error: "تخزين Backblaze غير مُعدّ بعد (المفاتيح ناقصة)" }, 503);

    // كل مستخدم يصل إلى مجلده فقط
    const own = (p: unknown) => typeof p === "string" && p.startsWith(user.id + "/") && !p.includes("..") && p.length < 400;

    if (op === "put" || op === "get") {
      if (!own(body.path)) return json({ error: "مسار غير مسموح" }, 403);
      const url = await presign(op === "put" ? "PUT" : "GET", body.path, op === "put" ? 3600 : 6 * 3600);
      return json({ url });
    }
    if (op === "delete") {
      const paths = (Array.isArray(body.paths) ? body.paths : []).filter(own);
      for (const p of paths) {
        const r = await aws!.fetch(objUrl(p), { method: "DELETE" });
        if (!r.ok && r.status !== 404) return json({ error: `تعذّر حذف الملف (B2 ${r.status})` }, 502);
      }
      return json({ deleted: paths.length });
    }
    if (op === "setup") {
      // تفعيل CORS على الحاوية ليتمكن المتصفح من الرفع والتنزيل مباشرة
      // Backblaze يشترط ترويسة Content-MD5 لطلب ضبط CORS
      const bytes = new TextEncoder().encode(CORS_XML);
      const md5 = encodeBase64(new Uint8Array(await stdCrypto.subtle.digest("MD5", bytes)));
      const r = await aws!.fetch(`${ENDPOINT}/${BUCKET}/?cors`, {
        method: "PUT", body: bytes, headers: { "Content-Type": "application/xml", "Content-MD5": md5 },
      });
      const text = await r.text();
      return json({ ok: r.ok, status: r.status, detail: r.ok ? "" : text.slice(0, 400) }, r.ok ? 200 : 502);
    }
    return json({ error: "عملية غير معروفة" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
