import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSocket, emitAck } from './socket.js';
import { useUi } from './store.jsx';

/**
 * Voice/video over WebRTC (full mesh) with Socket.IO signaling.
 * Uses the "perfect negotiation" pattern so either side may renegotiate (camera, screen share)
 * without glare. Mesh is ideal for small rooms; for large rooms plug an SFU (e.g. LiveKit) behind
 * the same signaling events.
 */
const VoiceCtx = createContext(null);

export function VoiceProvider({ children }) {
  const { toast } = useUi();
  const [room, setRoom] = useState(null); // { channelId, name, communityId, sessionId, canSpeak, canVideo }
  const [peers, setPeers] = useState({}); // socketId -> { user, stream, muted, deafened, video, screen, server_muted }
  const [local, setLocal] = useState({ muted: false, deafened: false, video: false, screen: false, serverMuted: false });
  const [localStream, setLocalStream] = useState(null);
  const [localVideo, setLocalVideo] = useState(null);
  const [speaking, setSpeaking] = useState({});
  const [captions, setCaptions] = useState(null);
  const [transcribing, setTranscribing] = useState(false);

  const pcs = useRef(new Map()); // socketId -> { pc, polite, makingOffer, ignoreOffer, videoSender }
  const iceServers = useRef([]);
  const audioStream = useRef(null);
  const videoTrack = useRef(null);
  const cameraStream = useRef(null);
  const screenStream = useRef(null);
  const roomRef = useRef(null);
  const recognizer = useRef(null);
  const analysers = useRef(new Map());
  const audioCtx = useRef(null);

  const signal = (to, data) => getSocket().emit('voice:signal', { to, data });

  const watchLevel = useCallback((key, stream) => {
    if (!stream || !stream.getAudioTracks().length) return;
    try {
      audioCtx.current ||= new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.current.createMediaStreamSource(stream);
      const an = audioCtx.current.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      analysers.current.set(key, { an, data: new Uint8Array(an.fftSize) });
    } catch { /* audio context unavailable */ }
  }, []);

  useEffect(() => {
    if (!room) return undefined;
    const t = setInterval(() => {
      const next = {};
      for (const [key, { an, data }] of analysers.current) {
        an.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
        next[key] = Math.sqrt(sum / data.length) > 0.04;
      }
      setSpeaking((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 180);
    return () => clearInterval(t);
  }, [room]);

  const closePeer = useCallback((sid) => {
    const entry = pcs.current.get(sid);
    if (entry) { entry.pc.close(); pcs.current.delete(sid); }
    analysers.current.delete(sid);
    setPeers((p) => { const n = { ...p }; delete n[sid]; return n; });
  }, []);

  const createPeer = useCallback((sid, user, info = {}) => {
    if (pcs.current.has(sid)) return pcs.current.get(sid);
    const me = getSocket().id;
    const pc = new RTCPeerConnection({ iceServers: iceServers.current });
    const entry = { pc, polite: me > sid, makingOffer: false, ignoreOffer: false, videoSender: null };
    pcs.current.set(sid, entry);
    setPeers((p) => ({ ...p, [sid]: { user, stream: null, muted: !!info.muted, deafened: !!info.deafened, video: !!info.video, screen: !!info.screen, server_muted: !!info.server_muted } }));

    audioStream.current?.getAudioTracks().forEach((t) => pc.addTrack(t, audioStream.current));
    if (videoTrack.current) entry.videoSender = pc.addTrack(videoTrack.current, new MediaStream([videoTrack.current]));

    pc.onicecandidate = ({ candidate }) => candidate && signal(sid, { candidate });
    pc.onnegotiationneeded = async () => {
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription();
        signal(sid, { description: pc.localDescription });
      } catch (err) { console.warn('negotiation failed', err); }
      finally { entry.makingOffer = false; }
    };
    pc.ontrack = ({ track, streams }) => {
      setPeers((p) => {
        const cur = p[sid];
        if (!cur) return p;
        const stream = cur.stream || new MediaStream();
        if (!stream.getTracks().includes(track)) stream.addTrack(track);
        if (track.kind === 'audio') watchLevel(sid, new MediaStream([track]));
        track.onunmute = () => setPeers((q) => (q[sid] ? { ...q, [sid]: { ...q[sid], v: Date.now() } } : q));
        return { ...p, [sid]: { ...cur, stream, v: Date.now() } };
      });
      void streams;
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce?.();
    };
    return entry;
  }, [watchLevel]);

  const cleanup = useCallback(() => {
    for (const sid of [...pcs.current.keys()]) closePeer(sid);
    audioStream.current?.getTracks().forEach((t) => t.stop());
    cameraStream.current?.getTracks().forEach((t) => t.stop());
    screenStream.current?.getTracks().forEach((t) => t.stop());
    audioStream.current = null; cameraStream.current = null; screenStream.current = null; videoTrack.current = null;
    recognizer.current?.stop(); recognizer.current = null;
    analysers.current.clear();
    roomRef.current = null;
    setRoom(null); setPeers({}); setLocalStream(null); setLocalVideo(null); setTranscribing(false); setCaptions(null);
    setLocal({ muted: false, deafened: false, video: false, screen: false, serverMuted: false });
  }, [closePeer]);

  // Signaling events
  useEffect(() => {
    const s = getSocket();
    const onJoined = ({ socket_id, user }) => { if (roomRef.current) createPeer(socket_id, user); };
    const onLeft = ({ socket_id }) => closePeer(socket_id);
    const onSignal = async ({ from, data }) => {
      const entry = pcs.current.get(from);
      if (!entry) return;
      const { pc } = entry;
      try {
        if (data.description) {
          const offerCollision = data.description.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
          entry.ignoreOffer = !entry.polite && offerCollision;
          if (entry.ignoreOffer) return;
          await pc.setRemoteDescription(data.description);
          if (data.description.type === 'offer') {
            await pc.setLocalDescription();
            signal(from, { description: pc.localDescription });
          }
        } else if (data.candidate) {
          try { await pc.addIceCandidate(data.candidate); } catch (err) { if (!entry.ignoreOffer) throw err; }
        }
      } catch (err) { console.warn('signal error', err); }
    };
    const onPeerUpdate = (u) => setPeers((p) => (p[u.socket_id] ? { ...p, [u.socket_id]: { ...p[u.socket_id], ...u } } : p));
    const onServerMute = ({ muted }) => {
      audioStream.current?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
      setLocal((l) => ({ ...l, serverMuted: muted, muted: muted || l.muted }));
      toast({ title: muted ? 'Você foi silenciado(a) por um moderador.' : 'Um moderador liberou seu microfone.' });
    };
    const onKicked = ({ reason }) => {
      cleanup();
      toast({ type: reason === 'elsewhere' ? undefined : 'error', title: reason === 'elsewhere' ? 'Você entrou em voz em outro dispositivo.' : 'Você foi desconectado(a) da chamada.' });
    };
    const onCaption = ({ user_id, text }) => { setCaptions({ user_id, text }); clearTimeout(onCaption.t); onCaption.t = setTimeout(() => setCaptions(null), 5000); };
    const onDisconnect = () => { if (roomRef.current) { cleanup(); toast({ type: 'error', title: 'Conexão perdida — você saiu da chamada.' }); } };
    s.on('voice:peer-joined', onJoined);
    s.on('voice:peer-left', onLeft);
    s.on('voice:signal', onSignal);
    s.on('voice:peer-update', onPeerUpdate);
    s.on('voice:server-mute', onServerMute);
    s.on('voice:kicked', onKicked);
    s.on('voice:caption', onCaption);
    s.on('disconnect', onDisconnect);
    return () => {
      s.off('voice:peer-joined', onJoined); s.off('voice:peer-left', onLeft); s.off('voice:signal', onSignal); s.off('voice:peer-update', onPeerUpdate);
      s.off('voice:server-mute', onServerMute); s.off('voice:kicked', onKicked); s.off('voice:caption', onCaption); s.off('disconnect', onDisconnect);
    };
  }, [createPeer, closePeer, cleanup, toast]);

  const join = useCallback(async ({ channelId, name, communityId }) => {
    if (roomRef.current?.channelId === channelId) return true;
    if (roomRef.current) await leave();
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      toast({ type: 'error', title: 'Microfone indisponível', body: 'Você entrará apenas para ouvir. Verifique as permissões do navegador.' });
    }
    const r = await emitAck('voice:join', { channel_id: channelId });
    if (!r.ok) { stream?.getTracks().forEach((t) => t.stop()); toast({ type: 'error', title: r.error }); return false; }
    iceServers.current = r.ice_servers;
    audioStream.current = stream;
    const startMuted = !r.can_speak || !stream;
    stream?.getAudioTracks().forEach((t) => { t.enabled = !startMuted; });
    if (stream) watchLevel('local', stream);
    setLocalStream(stream);
    const info = { channelId, name, communityId, sessionId: r.session_id, canSpeak: r.can_speak, canVideo: r.can_video };
    roomRef.current = info;
    setRoom(info);
    setLocal({ muted: startMuted, deafened: false, video: false, screen: false, serverMuted: !r.can_speak });
    if (startMuted && r.can_speak) emitAck('voice:update', { muted: true });
    for (const p of r.peers) createPeer(p.socket_id, p.user, p);
    return true;
  }, [createPeer, toast, watchLevel]); // eslint-disable-line react-hooks/exhaustive-deps

  const leave = useCallback(async () => {
    if (!roomRef.current) return;
    await emitAck('voice:leave', {});
    cleanup();
  }, [cleanup]);

  const setMuted = useCallback((muted) => {
    if (!audioStream.current) return toast({ type: 'error', title: 'Nenhum microfone disponível.' });
    if (!muted && local.serverMuted) return toast({ type: 'error', title: 'Você foi silenciado(a) por um moderador.' });
    audioStream.current.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    setLocal((l) => ({ ...l, muted }));
    emitAck('voice:update', { muted });
  }, [local.serverMuted, toast]);

  const setDeafened = useCallback((deafened) => {
    setLocal((l) => ({ ...l, deafened }));
    emitAck('voice:update', { deafened });
  }, []);

  /** Swap the single outgoing video track (camera ↔ screen ↔ none). */
  const setVideoTrack = useCallback((track) => {
    videoTrack.current = track;
    for (const entry of pcs.current.values()) {
      if (entry.videoSender) entry.videoSender.replaceTrack(track).catch(() => {});
      else if (track) entry.videoSender = entry.pc.addTrack(track, new MediaStream([track]));
    }
    setLocalVideo(track ? new MediaStream([track]) : null);
  }, []);

  const toggleCamera = useCallback(async () => {
    if (!roomRef.current?.canVideo) return toast({ type: 'error', title: 'Você não tem permissão para vídeo aqui.' });
    if (local.video) {
      cameraStream.current?.getTracks().forEach((t) => t.stop()); cameraStream.current = null;
      setVideoTrack(screenStream.current?.getVideoTracks()[0] || null);
      setLocal((l) => ({ ...l, video: false }));
      emitAck('voice:update', { video: false });
      return;
    }
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      screenStream.current?.getTracks().forEach((t) => t.stop()); screenStream.current = null;
      cameraStream.current = cam;
      setVideoTrack(cam.getVideoTracks()[0]);
      setLocal((l) => ({ ...l, video: true, screen: false }));
      emitAck('voice:update', { video: true, screen: false });
    } catch { toast({ type: 'error', title: 'Não foi possível acessar a câmera.' }); }
  }, [local.video, setVideoTrack, toast]);

  const toggleScreen = useCallback(async () => {
    if (!roomRef.current?.canVideo) return toast({ type: 'error', title: 'Você não tem permissão para compartilhar a tela aqui.' });
    const stop = () => {
      screenStream.current?.getTracks().forEach((t) => t.stop()); screenStream.current = null;
      setVideoTrack(cameraStream.current?.getVideoTracks()[0] || null);
      setLocal((l) => ({ ...l, screen: false }));
      emitAck('voice:update', { screen: false });
    };
    if (local.screen) return stop();
    try {
      const scr = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      screenStream.current = scr;
      const track = scr.getVideoTracks()[0];
      track.onended = stop;
      setVideoTrack(track);
      setLocal((l) => ({ ...l, screen: true }));
      emitAck('voice:update', { screen: true });
    } catch { /* user canceled */ }
  }, [local.screen, setVideoTrack, toast]);

  /** Live transcription via the browser's speech recognition (used for meeting summaries). */
  const toggleTranscription = useCallback(() => {
    if (recognizer.current) { recognizer.current.stop(); recognizer.current = null; setTranscribing(false); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast({ type: 'error', title: 'Seu navegador não suporta transcrição de voz.', body: 'Use Chrome ou Edge.' });
    const rec = new SR();
    rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal && !local.muted) getSocket().emit('voice:transcript', { text: e.results[i][0].transcript });
      }
    };
    rec.onend = () => { if (recognizer.current === rec) { try { rec.start(); } catch { /* ignore */ } } };
    rec.start();
    recognizer.current = rec;
    setTranscribing(true);
    toast({ title: 'Transcrição ativada', body: 'Sua fala será transcrita para gerar a ata da reunião.' });
  }, [local.muted, toast]);

  useEffect(() => () => { if (roomRef.current) { getSocket().emit('voice:leave'); cleanup(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(() => ({
    room, peers, local, localStream, localVideo, speaking, captions, transcribing,
    join, leave, setMuted, setDeafened, toggleCamera, toggleScreen, toggleTranscription,
    moderate: (socket_id, action) => emitAck('voice:moderate', { channel_id: room?.channelId, socket_id, action }),
    invite: (user_id) => emitAck('voice:invite', { user_id }),
  }), [room, peers, local, localStream, localVideo, speaking, captions, transcribing, join, leave, setMuted, setDeafened, toggleCamera, toggleScreen, toggleTranscription]);

  return (
    <VoiceCtx.Provider value={value}>
      {children}
      {/* Remote audio sinks live here so audio keeps playing while navigating. */}
      <div style={{ display: 'none' }}>
        {Object.entries(peers).map(([sid, p]) => <PeerAudio key={sid} stream={p.stream} muted={local.deafened} v={p.v} />)}
      </div>
    </VoiceCtx.Provider>
  );
}

function PeerAudio({ stream, muted, v }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && stream) { ref.current.srcObject = stream; ref.current.play?.().catch(() => {}); }
  }, [stream, v]);
  return <audio ref={ref} autoPlay muted={muted} />;
}

export const useVoice = () => useContext(VoiceCtx);
