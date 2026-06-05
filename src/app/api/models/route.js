import { NextResponse } from "next/server";

export const runtime = "nodejs";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;

const SUPPORTED_TASKS = [
  "Text Generation",
  "Text-to-Image",
  "Text Embeddings",
];

function normalizeTask(task, type) {
  if (typeof task === "string" && task.trim()) return task.trim();

  if (task && typeof task === "object") {
    return (
      task.name ||
      task.id ||
      task.label ||
      task.type ||
      "Other"
    );
  }

  return type || "Other";
}

function normalizeAuthor(model) {
  if (typeof model?.author === "string") return model.author;
  if (model?.author?.name) return model.author.name;
  if (typeof model?.provider === "string") return model.provider;
  if (model?.provider?.name) return model.provider.name;
  return "Cloudflare";
}

function inferKind(task, name) {
  const t = String(task || "").toLowerCase();
  const n = String(name || "").toLowerCase();

  if (t.includes("text-to-image")) return "image";
  if (t.includes("text embeddings")) return "embeddings";
  if (t.includes("text generation")) return "text";

  if (n.includes("flux") || n.includes("stable-diffusion")) return "image";
  if (n.includes("embedding")) return "embeddings";

  return "text";
}

function normalizeModel(model) {
  const modelName =
    model?.name ||
    model?.title ||
    model?.display_name ||
    model?.model_name ||
    "";

  const task = normalizeTask(model?.task, model?.type);
  const kind = inferKind(task, modelName);

  return {
    id: modelName,
    model: modelName,
    name: modelName,
    task,
    kind,
    author: normalizeAuthor(model),
    description: model?.description || "",
  };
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

    const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/models/search`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      const text = await response.text();

      return NextResponse.json(
        {
          success: false,
          error: text || `Cloudflare returned ${response.status}`,
        },
        { status: response.status }
      );
    }

    const json = await response.json();

    const rawModels = Array.isArray(json?.result) ? json.result : [];

    const models = rawModels
      .map(normalizeModel)
      .filter(
        (m) =>
          m.name &&
          m.name.startsWith("@cf/") &&
          SUPPORTED_TASKS.includes(m.task)
      )
      .sort((a, b) => {
        const taskCompare = a.task.localeCompare(b.task);
        if (taskCompare !== 0) return taskCompare;
        return a.name.localeCompare(b.name);
      });

    return NextResponse.json({
      success: true,
      count: models.length,
      result: models,
      categories: [
        "Text Generation",
        "Text-to-Image",
        "Text Embeddings",
      ],
    });
  } catch (error) {
    console.error(error);

    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Failed to load Cloudflare models",
      },
      { status: 500 }
    );
  }
}