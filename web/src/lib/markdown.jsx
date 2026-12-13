/**
 * Minimal, safe Markdown → HTML. Everything is HTML-escaped first; only a fixed set of tags
 * is produced afterwards, so user content can never inject markup.
 */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inline(s, { mentions, me } = {}) {
  const codes = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\|\|([^|]+)\|\|/g, '<span class="spoiler" tabindex="0">$1</span>')
    .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${url}</a>`)
    .replace(/(^|[^\w/])@([a-zA-Z0-9_.]{3,32})/g, (m, pre, name) => `${pre}<span class="mention${me && name.toLowerCase() === me.toLowerCase() ? ' me' : ''}" data-username="${name}">@${name}</span>`)
    .replace(/(^|\s)@(everyone|todos)\b/g, '$1<span class="mention everyone">@$2</span>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

export function renderMarkdown(src = '', opts = {}) {
  const blocks = [];
  let text = esc(src).replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, code) => { blocks.push(code.replace(/\n$/, '')); return `\u0001${blocks.length - 1}\u0001`; });
  const lines = text.split('\n');
  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of lines) {
    let m;
    if ((m = line.match(/^\u0001(\d+)\u0001$/))) { closeList(); out.push(`<pre><code>${blocks[Number(m[1])]}</code></pre>`); continue; }
    if (opts.rich && (m = line.match(/^(#{1,3})\s+(.*)$/))) { closeList(); out.push(`<h${m[1].length + 2}>${inline(m[2], opts)}</h${m[1].length + 2}>`); continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1], opts)}</li>`); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1], opts)}</li>`); continue; }
    closeList();
    if ((m = line.match(/^&gt;\s?(.*)$/))) { out.push(`<blockquote>${inline(m[1], opts)}</blockquote>`); continue; }
    out.push(line.trim() ? `<p>${inline(line, opts).replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${blocks[Number(i)]}</code>`)}</p>` : '<p class="gap"></p>');
  }
  closeList();
  return out.join('');
}

export function Markdown({ text, rich, me, className = '', onMentionClick }) {
  return (
    <div
      className={`md ${className}`}
      onClick={(e) => {
        const t = e.target;
        if (t.classList?.contains('spoiler')) t.classList.add('revealed');
        if (t.dataset?.username && onMentionClick) onMentionClick(t.dataset.username, e);
      }}
      dangerouslySetInnerHTML={{ __html: renderMarkdown(text, { rich, me }) }}
    />
  );
}
