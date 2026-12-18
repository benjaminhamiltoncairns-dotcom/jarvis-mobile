// Live voice on the phone: a WebRTC audio link straight to an OpenAI realtime model. The mic streams to OpenAI only
// while connected (the Talk button glows). Hangs up by itself after 3 minutes of silence to save cost.
import { createCall } from './openai.js';

export class LiveVoice {
  /** h: {key(), config(), onState(state, detail), onUser(text, final), onJarvis(text, final), onTool(name, args) -> Promise<string>, onUsage(usage),
   *      onNote(text): each finished sentence while note-taking is on} */
  constructor(h) { this.h = h; this.connected = false; this.connecting = false; this.idleMs = 3 * 60000; this.noteIdleMs = 30 * 60000; this.done = new Set(); this.pending = new Set(); this.active = false; this.again = false; this.noteMode = false; }
  async connect() {
    if (this.connected || this.connecting) return;
    this.connecting = true; this.h.onState?.('connecting');
    try {
      const pc = new RTCPeerConnection(); this.pc = pc;
      this.audio = new Audio(); this.audio.autoplay = true; this.audio.setAttribute('playsinline', '');
      pc.ontrack = (e) => { this.remote = e.streams[0]; this.audio.srcObject = e.streams[0]; this.audio.play().catch(() => {}); };
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((e) => { throw new Error(e.name === 'NotAllowedError' ? 'Microphone permission denied. Allow it in Settings › Safari (or the app) › Microphone.' : 'No microphone available.'); });
      this.mic.getAudioTracks().forEach((t) => pc.addTrack(t, this.mic));
      this.dc = pc.createDataChannel('oai-events');
      this.dc.onmessage = (m) => { let ev; try { ev = JSON.parse(m.data); } catch { return; } this._event(ev); };
      this.dc.onclose = () => { if (this.connected) this.disconnect('Voice link closed'); };
      pc.onconnectionstatechange = () => { if (['failed', 'disconnected'].includes(pc.connectionState) && this.connected) this.disconnect('Voice link lost'); };
      await pc.setLocalDescription(await pc.createOffer());
      const answer = await createCall({ key: this.h.key(), sdp: pc.localDescription.sdp, config: this.h.config() });
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      this.connected = true; this._touch(); this.h.onState?.('listening');
      this._idle = setInterval(() => { if (!this.active && Date.now() - this.last > (this.noteMode ? this.noteIdleMs : this.idleMs)) this.disconnect(this.noteMode ? 'Hung up after 30 quiet minutes (saves cost)' : 'Hung up after 3 minutes of quiet (saves cost)'); }, 10000);
    } catch (e) { this._teardown(); this.h.onState?.('error', e.message); throw e; }
    finally { this.connecting = false; }
  }
  disconnect(reason = '') { const was = this.connected; this._teardown(); if (was || reason) this.h.onState?.('off', reason); }
  _teardown() {
    clearInterval(this._idle); this.connected = false; this.active = false; this.again = false; this.noteMode = false; this.pending.clear();
    try { this.dc?.close(); } catch { /* */ } try { this.pc?.close(); } catch { /* */ }
    this.mic?.getTracks().forEach((t) => t.stop()); this.mic = null;
    if (this.audio) { this.audio.srcObject = null; this.audio = null; }
    this.remote = null;
  }
  /** Note-taking: JARVIS stops answering (the model only transcribes). turnDetection is the full setting to apply:
   *  notes.js noteTurnDetection() on, openai.js NORMAL_TURN off. */
  setNoteMode(on, turnDetection) {
    if (!this.connected) return false;
    this.noteMode = !!on;
    this._send({ type: 'session.update', session: { type: 'realtime', audio: { input: { turn_detection: turnDetection } } } });
    if (on) this.h.onState?.('notes');
    this._touch(); return true;
  }
  /** Stop JARVIS talking. */
  interrupt() { if (!this.connected) return; if (this.active) this._send({ type: 'response.cancel' }); this._send({ type: 'output_audio_buffer.clear' }); }
  sendText(text) {
    if (!this.connected) return false;
    this._send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    this._create(); this._touch(); return true;
  }
  _send(o) { if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(o)); }
  _touch() { this.last = Date.now(); }
  /** Ask for one reply. Waits while a reply is still running or a tool is still working, so several tool calls in one
   *  turn (e.g. Kinday and Outlook together) get ONE answer once all their results are in, not one answer each. */
  _create() {
    if (this.active || this.pending.size) { this.again = true; return; }
    this.again = false; this.active = true; this._send({ type: 'response.create' });
  }
  _event(ev) {
    switch (ev.type) {
      case 'input_audio_buffer.speech_started': this._touch(); this.h.onState?.('hearing'); break;
      case 'input_audio_buffer.speech_stopped': this.h.onState?.(this.noteMode ? 'notes' : 'thinking'); break;
      case 'conversation.item.input_audio_transcription.completed':
        if (this.noteMode) { // keep the words, drop the audio from the conversation: the summary later reads text only (cheaper)
          if (ev.item_id) this._send({ type: 'conversation.item.delete', item_id: ev.item_id });
          this.h.onNote?.(ev.transcript || ''); break;
        }
        this.h.onUser?.(ev.transcript || '', true); break;
      case 'response.created': this.active = true; this.text = ''; break;
      case 'response.output_audio_transcript.delta': case 'response.output_text.delta': this.text += ev.delta || ''; this.h.onJarvis?.(this.text, false); break;
      case 'response.output_audio_transcript.done': case 'response.output_text.done': this.h.onJarvis?.(ev.transcript || ev.text || this.text, true); break;
      case 'output_audio_buffer.started': this._touch(); this.h.onState?.('speaking'); break;
      case 'output_audio_buffer.stopped': case 'output_audio_buffer.cleared': this._touch(); this.h.onState?.(this.noteMode ? 'notes' : 'listening'); break;
      case 'response.function_call_arguments.done': this._tool(ev.call_id, ev.name, ev.arguments); break;
      case 'response.done':
        this.active = false;
        if (ev.response?.usage) this.h.onUsage?.(ev.response.usage);
        if (this.again) this._create();
        break;
      case 'error': if (!/active response/i.test(ev.error?.message || '')) this.h.onState?.('warn', ev.error?.message || 'Voice service error'); break;
      default:
    }
  }
  async _tool(id, name, argStr) {
    if (!id || this.done.has(id)) return;
    this.done.add(id); this.pending.add(id); this.h.onState?.('working', name);
    let out;
    try { let args = {}; try { args = JSON.parse(argStr || '{}'); } catch { /* */ } out = await this.h.onTool(name, args); }
    catch (e) { out = `Error: ${e.message}`; }
    this.pending.delete(id);
    if (!this.connected) return;
    this._send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output: String(out ?? 'Done.').slice(0, 6000) } });
    this._create(); this._touch();
  }
}
