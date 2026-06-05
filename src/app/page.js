"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  FileImage,
  FileText,
  PanelTopClose,
  PanelTopOpen,
  Send,
  Sparkles,
  X,
} from "lucide-react";

const MODES = [
  { id: "text", label: "Text", icon: Sparkles },
  { id: "image", label: "Image", icon: FileImage },
  { id: "embeddings", label: "Embeddings", icon: FileText },
];

function prettyTask(task = "") {
  return String(task)
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function formatModelGroup(group = "") {
  return String(group)
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

function taskToMode(task = "") {
  const t = String(task).toLowerCase();

  if (t.includes("text generation")) return "text";
  if (t.includes("text-to-image")) return "image";
  if (t.includes("text embeddings")) return "embeddings";

  return "text";
}

function isTextLikeFile(file) {
  const name = (file?.name || "").toLowerCase();
  const type = (file?.type || "").toLowerCase();

  return (
    type.startsWith("text/") ||
    type.includes("json") ||
    type.includes("xml") ||
    type.includes("yaml") ||
    type.includes("markdown") ||
    type.includes("csv") ||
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

function extractText(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";

  const keys = ["response", "text", "content", "output", "result", "message"];
  for (const key of keys) {
    if (typeof value[key] === "string") return value[key];
  }

  return "";
}

function findEmbeddingVector(value, seen = new Set()) {
  if (!value || typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    if (
      value.length > 4 &&
      value.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      return value;
    }

    for (const item of value) {
      const found = findEmbeddingVector(item, seen);
      if (found) return found;
    }
    return null;
  }

  if (Array.isArray(value.data)) {
    for (const item of value.data) {
      const found = findEmbeddingVector(item, seen);
      if (found) return found;
    }
  }

  for (const item of Object.values(value)) {
    const found = findEmbeddingVector(item, seen);
    if (found) return found;
  }

  return null;
}

function normalizeImageSource(value) {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("data:image/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("blob:")) return trimmed;

  const cleaned = trimmed.replace(/\s+/g, "");

  if (/^\/9j/i.test(cleaned)) {
    return `data:image/jpeg;base64,${cleaned}`;
  }

  if (/^iVBOR/i.test(cleaned)) {
    return `data:image/png;base64,${cleaned}`;
  }

  if (/^R0lGOD/i.test(cleaned)) {
    return `data:image/gif;base64,${cleaned}`;
  }

  if (/^UklGR/i.test(cleaned)) {
    return `data:image/webp;base64,${cleaned}`;
  }

  return null;
}

function extractImageSource(value, seen = new Set()) {
  if (value == null) return null;

  if (typeof value === "string") {
    return normalizeImageSource(value);
  }

  if (typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractImageSource(item, seen);
      if (found) return found;
    }
    return null;
  }

  const directKeys = [
    "image",
    "images",
    "b64_json",
    "base64",
    "dataUrl",
    "data_url",
    "result",
    "output",
  ];

  for (const key of directKeys) {
    if (key in value) {
      const found = extractImageSource(value[key], seen);
      if (found) return found;
    }
  }

  for (const item of Object.values(value)) {
    const found = extractImageSource(item, seen);
    if (found) return found;
  }

  return null;
}

function renderStructuredResult(data, onDownloadEmbeddings) {
  const image = extractImageSource(data);
  const text = extractText(data);
  const vector = findEmbeddingVector(data);

  if (image) {
    return <img src={image} alt="Generated visual" className="result-media" />;
  }

  if (vector) {
    const preview = vector.slice(0, 48);

    return (
      <div className="embedding-card">
        <div className="embedding-meta">
          <div className="embedding-title">Embedding vector</div>
          <div className="embedding-subtitle">Length: {vector.length} values</div>
        </div>

        <div className="embedding-values">
          <code>{preview.map((n) => Number(n).toFixed(4)).join(", ")}</code>
          {vector.length > preview.length ? <span> ...</span> : null}
        </div>

        <button
          type="button"
          className="download-embeddings-btn"
          onClick={() => onDownloadEmbeddings(data)}
        >
          Download JSON
        </button>
      </div>
    );
  }

  if (text) {
    return (
      <div className="markdown-body">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
      </div>
    );
  }

  return <pre className="result-json">{JSON.stringify(data, null, 2)}</pre>;
}

function getCapabilities(model, selectedMode) {
  const task = String(model?.task || "").toLowerCase();
  const name = String(model?.name || "").toLowerCase();

  const isTextGen = task.includes("text generation");
  const isImageGen = task.includes("text-to-image");
  const isEmb = task.includes("text embeddings");

  const visionLike =
    /vision|llava|scout|kimi|glm-4\.7|llama-4|llama-3\.2-11b-vision|mistral-small-3\.1|lucid-origin|phoenix|gpt-oss|qwen3|gemma-4/i.test(
      name
    );

  const imageEditLike =
    /img2img|inpaint|inpainting|multi-reference|reference|edit/i.test(name);

  return {
    image:
      (selectedMode === "text" && isTextGen && visionLike) ||
      (selectedMode === "image" && (isImageGen || imageEditLike)),
    document: selectedMode === "text" || selectedMode === "embeddings",
    embeddings: isEmb,
  };
}

export default function Home() {
  const [prompt, setPrompt] = useState("");
  const [activePrompt, setActivePrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [thinking, setThinking] = useState("");
  const [structuredResult, setStructuredResult] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);

  const [models, setModels] = useState([]);
  const [selectedMode, setSelectedMode] = useState("text");
  const [selectedModelId, setSelectedModelId] = useState("");
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState("");

  const [imageFile, setImageFile] = useState(null);
  const [documentFile, setDocumentFile] = useState(null);
  const [imagePreview, setImagePreview] = useState("");
  const [documentLabel, setDocumentLabel] = useState("");

  const imageInputRef = useRef(null);
  const documentInputRef = useRef(null);
  const bottomRef = useRef(null);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) || null,
    [models, selectedModelId]
  );

  const capabilities = useMemo(
    () => getCapabilities(selectedModel, selectedMode),
    [selectedModel, selectedMode]
  );

  const supportsImageInput = capabilities.image;
  const supportsDocumentInput = capabilities.document;

  const visibleModels = useMemo(() => {
    return models.filter((model) => taskToMode(model.task) === selectedMode);
  }, [models, selectedMode]);

  const groupedModels = useMemo(() => {
    const groups = new Map();

    for (const model of visibleModels) {
      const key = String(model.task || "Other");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(model);
    }

    return Array.from(groups.entries()).sort(([a], [b]) =>
      String(a).localeCompare(String(b))
    );
  }, [visibleModels]);

  useEffect(() => {
    if (bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [answer, thinking, structuredResult, isGenerating]);

  useEffect(() => {
    let alive = true;

    async function loadModels() {
      try {
        setModelsLoading(true);
        setModelsError("");

        const res = await fetch("/api/models");
        const data = await res.json();

        if (!res.ok || !data?.success) {
          throw new Error(data?.error || "Failed to load models");
        }

        const loaded = Array.isArray(data.result) ? data.result : [];
        if (!alive) return;

        setModels(loaded);

        const preferred =
          loaded.find((m) => taskToMode(m.task) === selectedMode) ||
          loaded[0] ||
          null;

        if (preferred) {
          setSelectedModelId(preferred.id);
        }
      } catch (error) {
        if (!alive) return;
        setModelsError(error?.message || "Failed to load models");
      } finally {
        if (alive) setModelsLoading(false);
      }
    }

    loadModels();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const next = visibleModels.find((m) => m.id === selectedModelId);
    if (!next && visibleModels.length) {
      setSelectedModelId(visibleModels[0].id);
    }
  }, [visibleModels, selectedModelId]);

  useEffect(() => {
    if (imageFile && !supportsImageInput) clearAttachment("image");
    if (documentFile && !supportsDocumentInput) clearAttachment("document");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportsImageInput, supportsDocumentInput]);

  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  function clearAttachment(kind) {
    if (kind === "image") {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
      setImageFile(null);
      setImagePreview("");
      if (imageInputRef.current) imageInputRef.current.value = "";
    }

    if (kind === "document") {
      setDocumentFile(null);
      setDocumentLabel("");
      if (documentInputRef.current) documentInputRef.current.value = "";
    }
  }

  function onSelectFile(kind, file) {
    if (!file) return;

    if (kind === "image") {
      clearAttachment("image");
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    }

    if (kind === "document") {
      clearAttachment("document");
      setDocumentFile(file);
      setDocumentLabel(file.name);
    }
  }

  function resetConversation() {
    setActivePrompt("");
    setAnswer("");
    setThinking("");
    setStructuredResult(null);
    setShowThinking(false);
  }

  function safeJsonResponse(text) {
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  }

  function downloadEmbeddingsJson(data) {
    const payload = {
      model: selectedModel?.name || selectedModelId,
      mode: selectedMode,
      prompt: activePrompt || prompt,
      generatedAt: new Date().toISOString(),
      response: data,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `embeddings-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleGenerate() {
    if (!selectedModel) return;

    const trimmed = prompt.trim();
    const hasFile = imageFile || documentFile;

    if (!trimmed && !hasFile) return;

    setIsGenerating(true);
    setActivePrompt(
      trimmed || imageFile?.name || documentFile?.name || ""
    );
    setAnswer("");
    setThinking("");
    setStructuredResult(null);
    setShowThinking(false);

    const promptToSend = trimmed || "";
    setPrompt("");

    try {
      const useMultipart = imageFile || documentFile;
      let res;

      if (useMultipart) {
        const formData = new FormData();
        formData.append("prompt", promptToSend);
        formData.append("model", selectedModel.id);
        formData.append("kind", selectedMode);

        if (imageFile) formData.append("image", imageFile);
        if (documentFile) formData.append("document", documentFile);

        res = await fetch("/api/generate", {
          method: "POST",
          body: formData,
        });
      } else {
        res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: promptToSend,
            model: selectedModel.id,
            kind: selectedMode,
          }),
        });
      }

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Request failed with ${res.status}`);
      }

      const contentType = res.headers.get("content-type") || "";

      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine.startsWith("data:")) continue;

            const data = trimmedLine.replace(/^data:\s*/, "");
            if (data === "[DONE]") continue;

            try {
              const payload = JSON.parse(data);
              const choice = payload?.choices?.[0];
              const delta = choice?.delta || {};

              if (delta.reasoning) {
                setThinking((prev) => prev + delta.reasoning);
              }

              if (delta.reasoning_content) {
                setThinking((prev) => prev + delta.reasoning_content);
              }

              if (delta.content) {
                setAnswer((prev) => prev + delta.content);
              }
            } catch (error) {
              console.error("SSE parse error:", error);
            }
          }
        }

        return;
      }

      const data = safeJsonResponse(await res.text());
      setStructuredResult(data);

      const text = extractText(data);
      if (text) setAnswer(text);
    } catch (error) {
      setAnswer(`Error: ${error?.message || "Unknown error"}`);
    } finally {
      setIsGenerating(false);
    }
  }

  function attachmentButton(kind, label, Icon, supported, onClick) {
    return (
      <button
        type="button"
        className={`attach-icon ${supported ? "" : "disabled-attach"}`}
        disabled={!supported}
        onClick={supported ? onClick : undefined}
        title={
          supported
            ? `Attach ${label.toLowerCase()}`
            : `${label} not supported by the selected model`
        }
      >
        <Icon size={16} />
      </button>
    );
  }

  const hasReasoning = Boolean(thinking.trim());
  const promptPlaceholder =
    selectedMode === "image"
      ? "Describe the image you want..."
      : selectedMode === "embeddings"
      ? "Enter text or attach a document to embed..."
      : "Ask anything...";

  return (
    <div className="app-container">
      <header className={`header ${headerCollapsed ? "collapsed" : ""}`}>
        <div className="header-top">
          <div className="header-title">Cloudflare AI</div>

          <button
            type="button"
            className="collapse-btn"
            onClick={() => setHeaderCollapsed(!headerCollapsed)}
          >
            {headerCollapsed ? (
              <PanelTopOpen size={18} />
            ) : (
              <PanelTopClose size={18} />
            )}
          </button>
        </div>

        {!headerCollapsed && (
          <div className="header-controls">
            <div className="mode-pills">
              {MODES.map((mode) => {
                const Icon = mode.icon;
                const active = selectedMode === mode.id;

                return (
                  <button
                    key={mode.id}
                    type="button"
                    className={`mode-pill ${active ? "active" : ""}`}
                    onClick={() => {
                      setSelectedMode(mode.id);
                      resetConversation();
                    }}
                  >
                    <Icon size={14} />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            <select
              className="model-select"
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              disabled={modelsLoading || !visibleModels.length}
            >
              {modelsLoading && <option>Loading models...</option>}
              {!modelsLoading && !visibleModels.length && (
                <option>No models available for this mode</option>
              )}

              {groupedModels.map(([group, items]) => (
                <optgroup key={group} label={formatModelGroup(group)}>
                  {items.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}
      </header>

      <main className="main-chat">
        {!activePrompt && !isGenerating && !structuredResult ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="empty-state"
          >
            <div className="icon-wrapper">
              <Sparkles size={32} />
            </div>
            <h2 className="shimmer-text">How can I help you today?</h2>
            <p className="subtitle">
              Text, image, and embeddings are handled from one interface with live model selection and formatted responses.
            </p>
          </motion.div>
        ) : (
          <div className="chat-thread">
            {activePrompt && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className="user-message"
              >
                {activePrompt}
              </motion.div>
            )}

            {(answer || structuredResult || isGenerating || hasReasoning) && (
              <div className="ai-response-block">
                <div className="ai-avatar">
                  <Bot size={20} />
                </div>

                <div className="ai-content-area">
                  <AnimatePresence>
                    {hasReasoning && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="thinking-section"
                      >
                        <button
                          type="button"
                          onClick={() => setShowThinking((prev) => !prev)}
                          className="thinking-toggle"
                        >
                          {showThinking ? (
                            <ChevronUp size={16} />
                          ) : (
                            <ChevronDown size={16} />
                          )}
                          <span>Thinking</span>
                        </button>

                        <AnimatePresence>
                          {showThinking && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              className="thinking-box markdown-body"
                            >
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {thinking}
                              </ReactMarkdown>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {answer && !structuredResult && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="markdown-body"
                    >
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {answer}
                      </ReactMarkdown>
                      {isGenerating && <span className="typing-indicator" />}
                    </motion.div>
                  )}

                  {structuredResult && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="structured-output"
                    >
                      {renderStructuredResult(
                        structuredResult,
                        downloadEmbeddingsJson
                      )}
                    </motion.div>
                  )}

                  {isGenerating && !answer && !structuredResult && (
                    <div className="markdown-body">
                      Generating<span className="typing-indicator" />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </main>

      <div className="input-wrapper">
        <div className="input-container">
          {(imageFile || documentFile) && (
            <div className="attachment-preview-area">
              {imageFile && (
                <div className="attachment-preview-card image">
                  <img
                    src={imagePreview}
                    alt="preview"
                    className="attachment-preview-image"
                  />
                  <button
                    type="button"
                    className="remove-attachment-btn"
                    onClick={() => clearAttachment("image")}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {documentFile && (
                <div className="attachment-file-card">
                  <FileText size={16} />
                  <span>{documentLabel}</span>

                  <button
                    type="button"
                    onClick={() => clearAttachment("document")}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="composer-row">
            <div className="attachment-toolbar">
              {attachmentButton(
                "image",
                "Image",
                FileImage,
                supportsImageInput,
                () => imageInputRef.current?.click()
              )}

              {attachmentButton(
                "document",
                "Document",
                FileText,
                supportsDocumentInput,
                () => documentInputRef.current?.click()
              )}
            </div>

            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleGenerate();
                }
              }}
              placeholder={promptPlaceholder}
              className="input-textarea"
              rows={1}
            />

            <button
              type="button"
              onClick={handleGenerate}
              disabled={
                (!prompt.trim() && !imageFile && !documentFile) ||
                !selectedModel ||
                isGenerating
              }
              className={`send-btn ${
                (prompt.trim() || imageFile || documentFile) &&
                selectedModel &&
                !isGenerating
                  ? "active"
                  : "disabled"
              }`}
            >
              <Send size={18} />
            </button>
          </div>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => onSelectFile("image", e.target.files?.[0] || null)}
        />

        <input
          ref={documentInputRef}
          type="file"
          accept=".txt,.md,.csv,.json,.html,.htm,.xml,.yaml,.yml,text/plain,text/markdown,application/json"
          hidden
          onChange={(e) =>
            onSelectFile("document", e.target.files?.[0] || null)
          }
        />
      </div>
    </div>
  );
}