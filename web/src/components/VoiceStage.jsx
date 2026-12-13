import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, MonitorUp, PhoneOff, Headphones, Captions, MoreVertical, UserPlus, Volume2, Phone } from 'lucide-react';
import { useVoice } from '../lib/voice.jsx';
import { useAuth, useUi } from '../lib/store.jsx';
import { P, can } from '../lib/permissions.js';
import { Avatar, useMenu, Modal } from './ui.jsx';

function VideoEl({ stream, muted = true, mirror, contain, v }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream; ref.current?.play?.().catch(() => {}); }, [stream, v]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={contain ? 'contain' : ''} style={mirror ? { transform: 'scaleX(-1)' } : undefined} />;
}

function Tile({ user, stream, showVideo, muted, speaking, screen, mirror, v, menu }) {
  return (
    <div className={`tile ${speaking ? 'speaking' : ''}`}>
      {showVideo && stream ? <VideoEl stream={stream} mirror={mirror} contain={screen} v={v} /> : <Avatar user={user} size={84} />}
      <div className="label">{muted && <MicOff size={13} color="#ff8a8a" />}{user?.display_name}{screen && ' · tela'}</div>
      {menu && <div className="tile-menu">{menu}</div>}
    </div>
  );
}

function InviteToCall({ onClose, candidates }) {
  const voice = useVoice();
  const { toast, toastError } = useUi();
  return (
    <Modal title="Convidar para a chamada" onClose={onClose}>
      {candidates.length === 0 ? <div className="muted">Ninguém disponível para convidar.</div> : candidates.map((u) => (
        <div key={u.id} className="member">
          <Avatar user={u} size={30} status /><span className="grow">{u.display_name}</span>
          <button className="btn sm primary" onClick={async () => { const r = await voice.invite(u.id); r.ok ? toast({ type: 'success', title: `Convite enviado para ${u.display_name}.` }) : toastError(r); }}>Convidar</button>
        </div>
      ))}
    </Modal>
  );
}

/**
 * Voice/video room UI for a channel. Shows a "join" screen if not connected to this room.
 * `perms`: channel permissions; `inviteCandidates`: users who may be invited.
 */
export default function VoiceStage({ channel, communityId, perms, inviteCandidates = [], title, participants = [] }) {
  const voice = useVoice();
  const { user } = useAuth();
  const [menu, openMenu] = useMenu();
  const [inviting, setInviting] = useState(false);
  const here = voice.room?.channelId === channel.id;

  if (!here) {
    return (
      <div className="voice-stage">
        <div className="center-fill" style={{ flex: 1 }}>
          <div style={{ textAlign: 'center', maxWidth: 420 }}>
            <div className="empty-icon" style={{ width: 72, height: 72, margin: '0 auto 16px', borderRadius: 22, display: 'grid', placeItems: 'center', background: 'var(--bg-3)' }}><Volume2 size={30} /></div>
            <h2 style={{ margin: '0 0 6px' }}>{title}</h2>
            <p className="muted" style={{ marginTop: 0 }}>{participants.length ? `${participants.length} pessoa(s) na sala agora.` : 'Ninguém na sala no momento.'}</p>
            <div className="row" style={{ justifyContent: 'center', gap: 6, marginBottom: 18, flexWrap: 'wrap' }}>
              {participants.map((p) => <Avatar key={p.socket_id} user={p.user} size={36} />)}
            </div>
            <button className="btn primary lg" disabled={!can(perms, P.CONNECT)} onClick={() => voice.join({ channelId: channel.id, name: title, communityId })}>
              <Phone size={18} />{participants.length ? 'Entrar na chamada' : 'Iniciar chamada'}
            </button>
            {!can(perms, P.CONNECT) && <p className="small error-text">Você não tem permissão para entrar nesta sala.</p>}
          </div>
        </div>
      </div>
    );
  }

  const peers = Object.entries(voice.peers);
  const canMute = communityId && can(perms, P.MUTE_MEMBERS);
  const canMove = communityId && can(perms, P.MOVE_MEMBERS);
  const captionUser = voice.captions && (voice.captions.user_id === user.id ? user : peers.find(([, p]) => p.user.id === voice.captions.user_id)?.[1]?.user);

  return (
    <div className="voice-stage" style={{ position: 'relative' }}>
      <div className="voice-grid">
        <Tile user={user} stream={voice.localVideo} showVideo={voice.local.video || voice.local.screen} muted={voice.local.muted} speaking={voice.speaking.local && !voice.local.muted} mirror={voice.local.video && !voice.local.screen} screen={voice.local.screen} />
        {peers.map(([sid, p]) => (
          <Tile key={sid} user={p.user} stream={p.stream} v={p.v} showVideo={p.video || p.screen} muted={p.muted} speaking={voice.speaking[sid] && !p.muted} screen={p.screen}
            menu={(canMute || canMove) && <button className="icon-btn sm" style={{ background: 'rgba(0,0,0,.5)', color: '#fff' }} onClick={(e) => openMenu(e, [
              canMute && { label: p.server_muted ? 'Liberar microfone' : 'Silenciar participante', onClick: () => voice.moderate(sid, p.server_muted ? 'unmute' : 'mute') },
              canMove && { label: 'Desconectar da sala', danger: true, onClick: () => voice.moderate(sid, 'disconnect') },
            ])}><MoreVertical size={14} /></button>} />
        ))}
      </div>
      {voice.captions && captionUser && <div className="captions"><b>{captionUser.display_name}:</b> {voice.captions.text}</div>}
      <div className="voice-controls">
        <button className={`vc-btn ${voice.local.muted ? 'off' : ''}`} title={voice.local.muted ? 'Ativar microfone' : 'Silenciar'} onClick={() => voice.setMuted(!voice.local.muted)}>{voice.local.muted ? <MicOff size={20} /> : <Mic size={20} />}</button>
        <button className={`vc-btn ${voice.local.deafened ? 'off' : ''}`} title="Ensurdecer" onClick={() => voice.setDeafened(!voice.local.deafened)}><Headphones size={20} /></button>
        <button className={`vc-btn ${voice.local.video ? 'on' : ''}`} title="Câmera" disabled={!voice.room.canVideo} onClick={voice.toggleCamera}>{voice.local.video ? <Video size={20} /> : <VideoOff size={20} />}</button>
        <button className={`vc-btn ${voice.local.screen ? 'on' : ''}`} title="Compartilhar tela" disabled={!voice.room.canVideo} onClick={voice.toggleScreen}><MonitorUp size={20} /></button>
        <button className={`vc-btn ${voice.transcribing ? 'on' : ''}`} title="Transcrição ao vivo (para ata com IA)" onClick={voice.toggleTranscription}><Captions size={20} /></button>
        <button className="vc-btn" title="Convidar" onClick={() => setInviting(true)}><UserPlus size={20} /></button>
        <button className="vc-btn leave" title="Sair" onClick={voice.leave}><PhoneOff size={20} /></button>
      </div>
      {menu}
      {inviting && <InviteToCall onClose={() => setInviting(false)} candidates={inviteCandidates.filter((u) => u.id !== user.id && !u.is_bot && !peers.some(([, p]) => p.user.id === u.id))} />}
    </div>
  );
}
