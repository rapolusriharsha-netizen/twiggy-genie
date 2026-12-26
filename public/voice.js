// Speech only populates an editable draft. It never submits the form.
export function speechControls(win, el) {
  const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
  const synth = win.speechSynthesis;
  const mic = el("mic"),
    field = el("msg"),
    speaker = el("read"),
    status = el("voiceStatus");
  const lang = () => (el("language").value === "hi" ? "hi-IN" : "en-IN");
  let current;
  if (!Recognition) {
    mic.hidden = true;
    status.textContent =
      "Voice input unavailable in this browser. You can still type.";
  } else mic.hidden = false;
  speaker.disabled = !synth || !win.SpeechSynthesisUtterance;
  function reset() {
    current = null;
    mic.textContent = "Speak";
    mic.setAttribute("aria-pressed", "false");
  }
  mic.onclick = () => {
    if (current) {
      current.stop();
      return;
    }
    try {
      synth?.cancel();
      const recognizer = new Recognition();
      current = recognizer;
      recognizer.lang = lang();
      recognizer.continuous = false;
      recognizer.interimResults = false;
      recognizer.maxAlternatives = 1;
      const start = field.value;
      let result = false;
      recognizer.onresult = (e) => {
        if (current !== recognizer) return;
        const text = e.results[e.resultIndex || 0][0].transcript.trim();
        if (!text) return;
        result = true;
        field.value = (start + " " + text).trim().slice(0, 500);
        field.focus();
        status.textContent = "Review the transcript, then press Send.";
      };
      recognizer.onerror = (e) => {
        if (current !== recognizer) return;
        result = true;
        status.textContent =
          {
            "not-allowed":
              "Microphone blocked. Allow access in browser settings or type instead.",
            "audio-capture": "No microphone found. You can type instead.",
            "no-speech": "I didn’t hear anything. Try again.",
            network:
              "Speech recognition is offline. Type your message instead.",
            "language-not-supported":
              "This speech language isn’t installed. Try English or type instead.",
          }[e.error] || "Listening stopped. Try again or type.";
        reset();
      };
      recognizer.onend = () => {
        if (current !== recognizer) return;
        if (!result) status.textContent = "Listening stopped.";
        reset();
      };
      mic.setAttribute("aria-pressed", "true");
      mic.textContent = "Stop";
      status.textContent = "Listening…";
      recognizer.start();
    } catch {
      reset();
      status.textContent =
        "Couldn’t start the microphone. You can type instead.";
    }
  };
  speaker.onchange = () => {
    if (!speaker.checked) synth?.cancel();
  };
  return {
    stop() {
      const r = current;
      reset();
      r?.abort();
      synth?.cancel();
      if (Recognition) status.textContent = "";
    },
    say(text, language, force = false) {
      if (speaker.disabled || (!force && !speaker.checked)) return;
      synth.cancel();
      const u = new win.SpeechSynthesisUtterance(
        text
          .replace(/₹/g, "rupees ")
          .replaceAll("×", " times ")
          .replaceAll("·", ", "),
      );
      u.lang = language === "hi" ? "hi-IN" : "en-IN";
      const voices = synth.getVoices();
      const match =
        voices.find((v) => v.lang === u.lang) ||
        voices.find((v) => v.lang.startsWith(u.lang.slice(0, 2)));
      if (match) u.voice = match;
      u.onerror = (e) => {
        if (!["interrupted", "canceled"].includes(e.error))
          status.textContent =
            "Couldn’t play this reply. Check your installed voices.";
      };
      synth.speak(u);
    },
  };
}
