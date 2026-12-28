"use client";

import React, { useState } from "react";

import { supabase } from "../utils/supabase";

export default function AiStudio() {
  const [captionInput, setCaptionInput] = useState("");
  const [captionTone, setCaptionTone] = useState("Cyberpunk");
  const [generatedCaptions, setGeneratedCaptions] = useState<string[]>([]);

  const [toxicityInput, setToxicityInput] = useState("");
  const [toxicityResult, setToxicityResult] = useState<{ score: number; label: string; color: string } | null>(null);

  const [factInput, setFactInput] = useState("");
  const [factResult, setFactResult] = useState<{ score: number; label: string; details: string } | null>(null);

  const [translateInput, setTranslateInput] = useState("");
  const [translateLang, setTranslateLang] = useState("Spanish");
  const [translatedText, setTranslatedText] = useState("");


  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState("");

  async function runAi<T>(endpoint: string, body: object, apply: (result: T) => void) {
    if (busy) return;
    setBusy(true);
    setAiError("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sign in to use AI Studio.");
      const response = await fetch("/api/ai/" + endpoint + "/", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok || result.source !== "model") {
        throw new Error(typeof result.error === "string" ? result.error : "AI Studio is temporarily unavailable.");
      }
      apply(result as T);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "AI Studio is temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  const handleGenerateCaptions = () => {
    if (!captionInput.trim()) return;
    setGeneratedCaptions([]);
    return runAi<{ captions: string[] }>("caption", { topic: captionInput, tone: captionTone }, result => setGeneratedCaptions(result.captions));
  };

  const handleCheckToxicity = () => {
    if (!toxicityInput.trim()) return;
    setToxicityResult(null);
    return runAi<{ score: number; label: string }>("toxicity", { text: toxicityInput }, result => {
      setToxicityResult({ ...result, color: result.score >= 70 ? "text-error" : "text-primary" });
    });
  };

  const handleCheckFact = () => {
    if (!factInput.trim()) return;
    setFactResult(null);
    return runAi<{ score: number; label: string; details: string }>("factcheck", { text: factInput }, setFactResult);
  };

  const handleTranslate = () => {
    if (!translateInput.trim()) return;
    setTranslatedText("");
    return runAi<{ translatedText: string }>("translate", { text: translateInput, targetLang: translateLang }, result => setTranslatedText(result.translatedText));
  };

  return (
    <div className="pt-20 pb-32 md:py-0 max-w-2xl mx-auto space-y-6">
      {aiError && <p role="alert" className="rounded-lg bg-error-container p-3 text-sm text-error">{aiError}</p>}
      {/* AI Assistant Greeting */}
      <section className="glass-panel p-6 rounded-lg border-white/50 relative overflow-hidden shadow-xl bg-white/70">
        <div className="absolute -top-10 -right-10 w-32 h-32 bg-primary/10 rounded-full blur-3xl animate-pulse"></div>
        <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-secondary/10 rounded-full blur-3xl animate-pulse"></div>
        <div className="flex items-start gap-4 relative z-10">
          <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-primary to-secondary flex items-center justify-center shadow-lg">
            <span className="material-symbols-outlined text-white text-3xl">smart_toy</span>
          </div>
          <div>
            <h2 className="font-bold text-2xl font-headline-md text-on-surface">A few words can go a long way.</h2>
            <p className="text-sm text-on-surface-variant leading-relaxed mt-1">
              Choose a tool below. Model results are suggestions to review before sharing.
            </p>
          </div>
        </div>
      </section>

      {/* Asymmetric Bento Tools Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Caption Generator Panel */}
        <div className="md:col-span-2 glass-panel p-5 rounded-lg border-white/50 shadow-md flex flex-col space-y-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-primary p-1 bg-primary/10 rounded-md">auto_stories</span>
              <h3 className="font-bold text-lg font-headline-sm text-on-surface">Caption Generator</h3>
            </div>

          </div>

          <p className="text-xs text-on-surface-variant leading-relaxed">
            Draft context-aware hooks, storytelling headers, and optimal hashtag combinations instantly.
          </p>

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Caption topic" value={captionInput}
              onChange={(e) => setCaptionInput(e.target.value)}
              placeholder="What are you sharing? (e.g., golden sunset, code render)"
              className="flex-1 bg-white/60 border border-black/5 rounded-full px-4 py-2 text-xs focus:ring-1 focus:ring-primary focus:border-transparent outline-none font-sans"
            />
            <select
              aria-label="Caption tone" value={captionTone}
              onChange={(e) => setCaptionTone(e.target.value)}
              className="bg-white/60 border border-black/5 rounded-full px-4 py-2 text-xs focus:ring-1 focus:ring-primary focus:border-transparent outline-none font-sans text-primary font-bold cursor-pointer"
            >
              <option value="Cyberpunk">Cyberpunk</option>
              <option value="Minimalist">Minimalist</option>
              <option value="Hype">Hype</option>
            </select>
          </div>

          <button
            onClick={handleGenerateCaptions}
            className="w-full py-2.5 bg-gradient-to-r from-primary to-secondary hover:opacity-90 active:scale-[0.98] transition-all text-white font-bold font-label-caps text-xs rounded-full shadow-lg shadow-primary/25"
          >
            {busy ? "LAUNCHING CREATOR..." : "GENERATE AI CAPTION"}
          </button>

          {generatedCaptions.length > 0 && (
            <div className="p-3 bg-surface-container-low/50 rounded-lg border border-primary/10 space-y-2 max-h-40 overflow-y-auto no-scrollbar">
              <p className="text-[10px] font-bold text-primary tracking-widest uppercase font-label-caps">
                AI Suggestion Outputs:
              </p>
              {generatedCaptions.map((cap, i) => (
                <div
                  key={i}
                  onClick={() => {
                    navigator.clipboard.writeText(cap);
                    alert("Copied to clipboard!");
                  }}
                  className="p-2 bg-white/80 border border-black/5 hover:border-primary/30 rounded cursor-pointer text-xs text-on-surface transition-all"
                >
                  {cap}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Toxicity Checking Panel */}
        <div className="md:col-span-2 glass-panel p-5 rounded-lg border-white/50 shadow-md flex flex-col space-y-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-error p-1 bg-error-container/20 rounded-md">security</span>
            <h4 className="font-bold text-sm font-headline-sm text-on-surface">Community Toxicity Guard</h4>
          </div>
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Estimate whether text contains toxic language.
          </p>
          <input
            type="text"
            aria-label="Text to check for toxicity" value={toxicityInput}
            onChange={(e) => setToxicityInput(e.target.value)}
            placeholder="Type content to check toxicity..."
            className="w-full bg-white/60 border border-black/5 rounded-full px-4 py-2.5 text-xs outline-none focus:ring-1 focus:ring-primary focus:border-transparent font-sans"
          />
          <button type="button" onClick={handleCheckToxicity} disabled={busy || !toxicityInput.trim()} className="text-sm font-semibold text-primary">
            {busy ? "Working…" : "Check toxicity"}
          </button>
          {toxicityResult && (
            <div className={`p-3 rounded-lg border text-xs font-semibold ${toxicityResult.color}`}>
              <div className="flex justify-between items-center">
                <span>{toxicityResult.label}</span>
                <span className="text-[10px] font-bold font-label-caps uppercase">{toxicityResult.score}% Rating</span>
              </div>
            </div>
          )}
        </div>

        {/* Claim Classifier authenticity Panel */}
        <div className="glass-panel p-5 rounded-lg border-white/50 shadow-md flex flex-col space-y-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-tertiary p-1 bg-tertiary-fixed/30 rounded-md">fact_check</span>
            <h4 className="font-bold text-sm font-headline-sm text-on-surface">Claim Classifier Checker</h4>
          </div>
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Classify text as a factual claim, opinion, or prediction.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Claim to classify" value={factInput}
              onChange={(e) => setFactInput(e.target.value)}
              placeholder="e.g., Flat Earth is real"
              className="flex-1 bg-white/60 border border-black/5 rounded-full px-4 py-2 text-xs outline-none focus:ring-1 focus:ring-primary focus:border-transparent font-sans"
            />
            <button
              onClick={handleCheckFact} disabled={busy || !factInput.trim()}
              className="bg-primary text-white px-4 py-2 rounded-full text-xs font-bold font-label-caps shadow active:scale-95 transition-all"
            >
              SCAN
            </button>
          </div>
          {factResult && (
            <div className="p-3 bg-surface-container-high/60 border border-black/5 rounded-lg text-xs space-y-1">
              <div className="flex justify-between items-center font-bold">
                <span className={"text-primary"}>{factResult.label}</span>
                <span>{factResult.score}% model confidence</span>
              </div>
              <p className="text-[10px] text-on-surface-variant leading-snug">{factResult.details}</p>
            </div>
          )}
        </div>

        {/* Translation */}
        <div className="glass-panel p-5 rounded-lg border-white/50 shadow-md flex flex-col space-y-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-primary p-1 bg-primary/10 rounded-md">translate</span>
            <h4 className="font-bold text-sm font-headline-sm text-on-surface">Global Voice Translation</h4>
          </div>
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Translate English text into Spanish or French.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Text to translate" value={translateInput}
              onChange={(e) => setTranslateInput(e.target.value)}
              placeholder="e.g., hello digital world"
              className="flex-1 bg-white/60 border border-black/5 rounded-full px-4 py-2 text-xs outline-none focus:ring-1 focus:ring-primary focus:border-transparent font-sans"
            />
            <select
              aria-label="Translation language" value={translateLang}
              onChange={(e) => setTranslateLang(e.target.value)}
              className="bg-white/60 border border-black/5 rounded-full px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-primary font-sans text-primary font-semibold cursor-pointer"
            >
              <option value="Spanish">Spanish</option>
              <option value="French">French</option>
            </select>
          </div>
          <button
            onClick={handleTranslate} disabled={busy || !translateInput.trim()}
            className="w-full py-2 bg-primary hover:bg-primary-container text-white rounded-full text-xs font-bold font-label-caps shadow active:scale-95 transition-all"
          >
            TRANSLATE
          </button>
          {translatedText && (
            <div className="p-3 bg-primary-fixed/20 border border-primary/10 rounded-lg text-xs font-semibold text-primary">
              {translatedText}
            </div>
          )}
        </div>

      </div>

    </div>
  );
}

