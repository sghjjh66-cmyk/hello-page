const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const supabaseAnon = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

const app = express();
app.use(express.json({ limit: "20mb" }));
app.use(express.static(__dirname));
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 24 },
  })
);

app.post("/api/signup", async (req, res) => {
  const { login_id, password } = req.body || {};
  if (!login_id || !password) {
    return res.status(400).json({ error: "아이디와 비밀번호를 입력해주세요." });
  }

  const { data: existing, error: lookupError } = await supabase
    .from("user")
    .select("id")
    .eq("login_id", login_id)
    .maybeSingle();

  if (lookupError) {
    return res.status(500).json({ error: "회원가입 중 오류가 발생했습니다." });
  }
  if (existing) {
    return res.status(409).json({ error: "이미 사용 중인 아이디입니다." });
  }

  const password_hash = await bcrypt.hash(password, 10);
  const { error: insertError } = await supabase
    .from("user")
    .insert({ login_id, password_hash });

  if (insertError) {
    if (insertError.code === "23505") {
      return res.status(409).json({ error: "이미 사용 중인 아이디입니다." });
    }
    return res.status(500).json({ error: "회원가입 중 오류가 발생했습니다." });
  }

  res.json({ ok: true });
});

app.post("/api/login", async (req, res) => {
  const { login_id, password } = req.body || {};
  if (!login_id || !password) {
    return res.status(400).json({ error: "아이디와 비밀번호를 입력해주세요." });
  }

  const { data: user, error } = await supabase
    .from("user")
    .select("id, login_id, password_hash")
    .eq("login_id", login_id)
    .maybeSingle();

  if (error || !user) {
    return res.status(401).json({ error: "아이디 또는 비밀번호가 일치하지 않습니다." });
  }

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) {
    return res.status(401).json({ error: "아이디 또는 비밀번호가 일치하지 않습니다." });
  }

  req.session.userId = user.id;
  req.session.loginId = user.login_id;
  res.json({ ok: true, login_id: user.login_id });
});

app.get("/api/me", (req, res) => {
  if (req.session.userId) {
    res.json({ loggedIn: true, login_id: req.session.loginId });
  } else {
    res.json({ loggedIn: false });
  }
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.post("/api/chat", async (req, res) => {
  const { question, context, history } = req.body || {};

  if (!question || typeof question !== "string" || !question.trim()) {
    return res.status(400).json({ error: "질문을 입력해주세요." });
  }
  if (!context || typeof context !== "string" || !context.trim()) {
    return res.status(400).json({ error: "먼저 문서를 올려주세요." });
  }
  if (!process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: "서버에 OpenAI 키가 설정되어 있지 않습니다." });
  }

  const systemPrompt =
    "당신은 친절한 선생님입니다. 사용자가 올린 문서 내용만을 근거로 질문에 답변하세요. " +
    "문서에 없는 내용은 절대 추측하거나 지어내지 말고, 반드시 \"문서에 없습니다.\"라고 답변하세요. " +
    "항상 정중한 한국어 존댓말을 사용하고, 쉽고 친절하게 설명하되 문서에 있는 내용은 빠짐없이 답변에 포함하세요.";

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "system", content: `다음은 사용자가 올린 문서 내용입니다.\n\n${context}` },
  ];

  if (Array.isArray(history)) {
    for (const turn of history) {
      if (
        turn &&
        (turn.role === "user" || turn.role === "assistant") &&
        typeof turn.content === "string"
      ) {
        messages.push({ role: turn.role, content: turn.content });
      }
    }
  }

  messages.push({ role: "user", content: question });

  try {
    const openaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages,
        temperature: 0.2,
      }),
    });

    if (!openaiRes.ok) {
      const errText = await openaiRes.text();
      console.error("OpenAI API error:", errText);
      return res.status(502).json({ error: "AI 응답 중 오류가 발생했습니다." });
    }

    const data = await openaiRes.json();
    const answer = data.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      return res.status(502).json({ error: "AI 응답을 받지 못했습니다." });
    }

    res.json({ answer });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: "AI 응답 중 오류가 발생했습니다." });
  }
});

async function summarizeTitle(question, answer) {
  const fallback = question.slice(0, 20);
  if (!process.env.OPENAI_API_KEY) {
    return fallback;
  }

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "다음 질문과 답변을 바탕으로 대화 제목을 한국어로 15자 이내로 아주 짧게 요약해줘. 따옴표나 마침표 없이 제목만 출력해.",
          },
          { role: "user", content: `질문: ${question}\n답변: ${answer}` },
        ],
        temperature: 0.3,
        max_tokens: 30,
      }),
    });

    if (!res.ok) return fallback;
    const data = await res.json();
    const title = data.choices?.[0]?.message?.content
      ?.trim()
      .replace(/^["'“”]|["'“”]$/g, "");
    return title || fallback;
  } catch (err) {
    return fallback;
  }
}

app.post("/api/sessions", async (req, res) => {
  const { documentText, messages } = req.body || {};

  if (!documentText || typeof documentText !== "string" || !documentText.trim()) {
    return res.status(400).json({ error: "저장할 문서 내용이 없습니다." });
  }

  const validMessages = Array.isArray(messages)
    ? messages.filter(
        (m) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim()
      )
    : [];

  if (validMessages.length === 0) {
    return res.status(400).json({ error: "저장할 대화 내용이 없습니다." });
  }

  const firstUser = validMessages.find((m) => m.role === "user");
  const firstAssistant = validMessages.find((m) => m.role === "assistant");
  const title = firstUser
    ? await summarizeTitle(firstUser.content, firstAssistant ? firstAssistant.content : "")
    : "새 대화";

  const { data: newSession, error: sessionError } = await supabaseAnon
    .from("chat_session")
    .insert({ title, document_text: documentText })
    .select()
    .single();

  if (sessionError || !newSession) {
    console.error("Session insert error:", sessionError);
    return res.status(500).json({ error: "대화 저장 중 오류가 발생했습니다." });
  }

  const rows = validMessages.map((m) => ({
    session_id: newSession.id,
    role: m.role,
    content: m.content,
  }));

  const { error: messagesError } = await supabaseAnon.from("chat_message").insert(rows);
  if (messagesError) {
    console.error("Message insert error:", messagesError);
    return res.status(500).json({ error: "대화 저장 중 오류가 발생했습니다." });
  }

  res.json({ id: newSession.id, title: newSession.title, created_at: newSession.created_at });
});

app.get("/api/sessions", async (req, res) => {
  const { data, error } = await supabaseAnon
    .from("chat_session")
    .select("id, title, created_at")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Session list error:", error);
    return res.status(500).json({ error: "대화 목록을 불러오지 못했습니다." });
  }

  res.json({ sessions: data });
});

app.get("/api/sessions/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: "잘못된 대화 번호입니다." });
  }

  const { data: sessionRow, error: sessionError } = await supabaseAnon
    .from("chat_session")
    .select("id, title, document_text, created_at")
    .eq("id", id)
    .maybeSingle();

  if (sessionError || !sessionRow) {
    return res.status(404).json({ error: "대화를 찾을 수 없습니다." });
  }

  const { data: messageRows, error: messagesError } = await supabaseAnon
    .from("chat_message")
    .select("role, content, created_at")
    .eq("session_id", id)
    .order("created_at", { ascending: true });

  if (messagesError) {
    console.error("Message list error:", messagesError);
    return res.status(500).json({ error: "대화 내용을 불러오지 못했습니다." });
  }

  res.json({ session: sessionRow, messages: messageRows });
});

app.delete("/api/sessions/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: "잘못된 대화 번호입니다." });
  }

  const { error } = await supabaseAnon.from("chat_session").delete().eq("id", id);
  if (error) {
    console.error("Session delete error:", error);
    return res.status(500).json({ error: "대화 삭제 중 오류가 발생했습니다." });
  }

  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
