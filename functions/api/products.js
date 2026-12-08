
import { isAdmin, json, readJson } from "../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  const adminView = new URL(request.url).searchParams.get("admin") === "1";
  if (adminView && !(await isAdmin(request, env)))
    return json({ error: "Admin login required." }, 401);

  const sql = adminView
    ? "SELECT * FROM products ORDER BY id DESC"
    : "SELECT * FROM products WHERE active = 1 ORDER BY id DESC";

  const { results = [] } = await env.DB.prepare(sql).all();
  return json({ products: results });
}

export async function onRequestPost({ request, env }) {
  if (!(await isAdmin(request, env)))
    return json({ error: "Admin login required." }, 401);

  const p = await readJson(request);
  const error = validateProduct(p);
  if (error) return json({ error }, 400);

  try {
    const result = await env.DB.prepare(
      `INSERT INTO products
      (sku, name, description, price, stock, image_url, category, active, hsn_code, weight_gram)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      clean(p.sku), clean(p.name), clean(p.description),
      Number(p.price), Number(p.stock), clean(p.image_url),
      clean(p.category), p.active === 0 ? 0 : 1,
      clean(p.hsn_code), Number(p.weight_gram || 0)
    ).run();

    return json({ ok: true, id: result.meta?.last_row_id }, 201);
  } catch (e) {
    return json({ error: e.message || "Product could not be saved." }, 400);
  }
}

export async function onRequestPut({ request, env }) {
  if (!(await isAdmin(request, env)))
    return json({ error: "Admin login required." }, 401);

  const p = await readJson(request);
  const error = validateProduct(p);

  if (error || !Number.isInteger(Number(p?.id)) || Number(p.id) < 1)
    return json({ error: error || "Valid product id required." }, 400);

  try {
    await env.DB.prepare(
      `UPDATE products SET sku=?, name=?, description=?, price=?,
      stock=?, image_url=?, category=?, active=?, hsn_code=?, weight_gram=?
      WHERE id=?`
    ).bind(
      clean(p.sku), clean(p.name), clean(p.description),
      Number(p.price), Number(p.stock), clean(p.image_url),
      clean(p.category), p.active === 0 ? 0 : 1,
      clean(p.hsn_code), Number(p.weight_gram || 0),
      Number(p.id)
    ).run();

    return json({ ok: true });
  } catch (e) {
    return json({ error: e.message || "Product could not be updated." }, 400);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!(await isAdmin(request, env)))
    return json({ error: "Admin login required." }, 401);

  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1)
    return json({ error: "Valid product id required." }, 400);

  await env.DB.prepare(
    "UPDATE products SET active = 0 WHERE id = ?"
  ).bind(id).run();

  return json({ ok: true });
}

function clean(v) {
  return typeof v === "string" ? v.trim().slice(0, 4000) : "";
}

function validateProduct(p) {
  if (!p || typeof p.name !== "string" || !p.name.trim())
    return "Product name is required.";

  if (!Number.isFinite(Number(p.price)) || Number(p.price) < 0)
    return "Valid price required.";

  if (!Number.isInteger(Number(p.stock)) || Number(p.stock) < 0)
    return "Valid stock quantity required.";

  if (p.weight_gram !== undefined &&
      (!Number.isInteger(Number(p.weight_gram)) || Number(p.weight_gram) < 0))
    return "Valid weight required.";

  return null;
}
