import { NextResponse } from "next/server";

export const runtime = "nodejs";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;

function toText(value, fallback = "") {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return fallback;
}

function isTextLikeFile(file) {
  const name = (file?.name || "").toLowerCase();
  const type = (file?.type || "").toLowerCase();

  return (
    type.startsWith("text/") ||
    type.includes("json") ||
    type.includes("xml") ||
    type.includes("yaml") ||
    type.includes("x-yaml") ||
    type.includes("csv") ||
    type.includes("markdown") ||
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    name.endsWith(".csv") ||
    name.endsWith(".json") ||
    name.endsWith(".html") ||
    name.endsWith(".htm") ||
    name.endsWith(".xml") ||
    name.endsWith(".yaml") ||
    name.endsWith(".yml") ||
    name.endsWith(".log")
  );
}

function candidateIds(model) {
  return [
    model?.name,
    model?.slug,
    model?.model_name,
    model?.display_name,
    model?.id,
  ]
    .map((v) => toText(v))
    .filter(Boolean);
}

function pickRunnableId(model) {
  const ids = candidateIds(model);
  return ids.find((v) => v.startsWith("@")) || ids.find((v) => v.includes("/")) || "";
}

function normalizeTask(task, type) {
  if (typeof task === "string" && task.trim()) return task.trim();

  if (task && typeof task === "object") {
    return (
      toText(task.name) ||
      toText(task.id) ||
      toText(task.label) ||
      toText(task.type) ||
      toText(type) ||
      "Other"
    );
  }

  return toText(type) || "Other";
}

function inferKind({ id, name, task, description }) {
  const haystack = `${id} ${name} ${task} ${description}`.toLowerCase();

  if (haystack.includes("embedding")) return "embeddings";
  if (haystack.includes("image")) return "image";
  return "text";
}

function normalizeModel(model) {
  const id = pickRunnableId(model);
  const name =
    toText(model?.display_name) ||
    toText(model?.title) ||
    toText(model?.name) ||
    toText(model?.model_name) ||
    (id ? id.split("/").pop() : "");

  const task = normalizeTask(model?.task, model?.type);
  const description = toText(model?.description);
  const kind = inferKind({ id, name, task, description });

  return {
    id,
    name: name || id,
    task,
    kind,
    description,
  };
}

async function parseInput(req) {
  const contentType = req.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();

    const prompt = toText(formData.get("prompt"));
    const model = toText(formData.get("model"));
    const kind = toText(formData.get("kind")) || "text";

    const image = formData.get("image");
    const documentFile = formData.get("document");

    let documentText = "";

    if (documentFile instanceof File && documentFile.size > 0) {
      if (isTextLikeFile(documentFile)) {
        documentText = await documentFile.text();
      } else {
        return {
          error: {
            status: 400,
            message:
              "Document uploads in this demo support text-readable files such as .txt, .md, .csv, .json, .html, .xml, .yaml, and .yml.",
          },
        };
      }
    }

    return {
      prompt,
      model,
      kind,
      image: image instanceof File && image.size > 0 ? image : null,
      documentText,
    };
  }

  const json = await req.json();

  return {
    prompt: toText(json?.prompt),
    model: toText(json?.model),
    kind: toText(json?.kind) || "text",
    image: null,
    documentText: toText(json?.documentText),
  };
}

function dataUrlFromFile(file) {
  return file.arrayBuffer().then((buffer) => {
    const base64 = Buffer.from(buffer).toString("base64");
    const mime = file.type || "application/octet-stream";
    return `data:${mime};base64,${base64}`;
  });
}

function combinePromptAndDocument(prompt, documentText) {
  const parts = [];

  if (prompt && prompt.trim()) {
    parts.push(prompt.trim());
  }

  if (documentText && documentText.trim()) {
    parts.push(`Document:\n${documentText.trim()}`);
  }

  return parts.join("\n\n").trim();
}

function buildFormData({ prompt, image }) {
  const formData = new FormData();

  if (prompt) formData.append("prompt", prompt);
  if (image) formData.append("image", image, image.name || "image");

  return formData;
}

async function proxyRunModel({ model, body, headers = {} }) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${model}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        ...headers,
      },
      body,
    }
  );

  const contentType = res.headers.get("content-type") || "application/json";
  const text = await res.text();

  return new Response(text, {
    status: res.status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
    },
  });
}

export async function GET() {
  try {
    if (!ACCOUNT_ID || !API_TOKEN) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN",
        },
        { status: 500 }
      );
    }

    const all = [];
    const seen = new Set();
    let page = 1;
    const perPage = 100;

    while (page <= 20) {
      const url = new URL(
        `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/models/search`
      );
      url.searchParams.set("page", String(page));
      url.searchParams.set("per_page", String(perPage));
      url.searchParams.set("hide_experimental", "false");

      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${API_TOKEN}`,
        },
        cache: "no-store",
      });

      if (!res.ok) {
        const text = await res.text();
        return NextResponse.json(
          {
            success: false,
            error: text || `Model search failed with status ${res.status}`,
          },
          { status: res.status }
        );
      }

      const json = await res.json();

      const items = Array.isArray(json?.result)
        ? json.result
        : Array.isArray(json?.data)
        ? json.data
        : [];

      if (!items.length) break;

      for (const item of items) {
        const normalized = normalizeModel(item);

        if (!normalized.id) continue;
        if (seen.has(normalized.id)) continue;
        if (!normalized.id.startsWith("@")) continue;

        seen.add(normalized.id);
        all.push(normalized);
      }

      if (items.length < perPage) break;
      page += 1;
    }

    all.sort((a, b) => {
      const kindDiff = String(a.kind).localeCompare(String(b.kind));
      if (kindDiff !== 0) return kindDiff;
      return String(a.name).localeCompare(String(b.name));
    });

    return NextResponse.json({
      success: true,
      count: all.length,
      result: all,
    });
  } catch (error) {
    console.error("Cloudflare models error:", error);

    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Failed to load Cloudflare models",
      },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    if (!ACCOUNT_ID || !API_TOKEN) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN",
        },
        { status: 500 }
      );
    }

    const input = await parseInput(req);

    if (input?.error) {
      return NextResponse.json(
        { success: false, error: input.error.message },
        { status: input.error.status || 400 }
      );
    }

    const { prompt, model, kind, image, documentText } = input;

    if (!model) {
      return NextResponse.json(
        { success: false, error: "Model is required" },
        { status: 400 }
      );
    }

    if (!model.startsWith("@")) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Selected item is not a runnable Cloudflare AI model. Pick a model name that starts with @cf/.",
        },
        { status: 400 }
      );
    }

    const effectivePrompt = combinePromptAndDocument(prompt, documentText);

    if (!effectivePrompt && !image) {
      return NextResponse.json(
        { success: false, error: "Prompt or document input is required" },
        { status: 400 }
      );
    }

    const normalizedKind = String(kind || "text").toLowerCase();

    if (normalizedKind === "embeddings") {
      const embeddingInput = effectivePrompt || prompt || documentText || "";

      const upstream = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1/embeddings`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            input: embeddingInput,
          }),
        }
      );

      const text = await upstream.text();
      const ct = upstream.headers.get("content-type") || "application/json";

      return new Response(text, {
        status: upstream.status,
        headers: {
          "Content-Type": ct,
          "Cache-Control": "no-cache",
        },
      });
    }

    if (normalizedKind === "text") {
      const messages = [
        {
          role: "user",
          content: image
            ? [
                {
                  type: "text",
                  text:
                    effectivePrompt ||
                    "Analyze the attached image and any attached document.",
                },
                {
                  type: "image_url",
                  image_url: { url: await dataUrlFromFile(image) },
                },
              ]
            : effectivePrompt || "Respond to the provided input.",
        },
      ];

      const upstream = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1/chat/completions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            stream: true,
            messages,
          }),
        }
      );

      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          "Content-Type":
            upstream.headers.get("content-type") ||
            "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    if (normalizedKind === "image") {
      const body = image
        ? buildFormData({
            prompt: effectivePrompt || prompt || "Generate an image.",
            image,
          })
        : JSON.stringify({
            prompt: effectivePrompt || prompt || "Generate an image.",
          });

      const headers =
        body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" };

      const finalBody =
        body instanceof FormData ? body : JSON.stringify({
          prompt: effectivePrompt || prompt || "Generate an image.",
        });

      return await proxyRunModel({
        model,
        body: finalBody,
        headers,
      });
    }

    const fallbackBody = JSON.stringify({
      prompt: effectivePrompt || prompt || "",
    });

    return await proxyRunModel({
      model,
      body: fallbackBody,
      headers: {
        "Content-Type": "application/json",
      },
    });
  } catch (error) {
    console.error("Cloudflare generate error:", error);

    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Generation failed",
      },
      { status: 500 }
    );
  }
}