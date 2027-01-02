import { escapeHtml } from '../utils';

/** Who answered, by Cloudflare's CF-Cache-Status. Anything else came from the API. */
const ANSWERED_BY: Record<string, string> = {
  HIT: 'CDN',
  STALE: 'CDN',
  UPDATING: 'CDN',
  REVALIDATED: 'CDN, checked',
};

export function initCaching() {
  const content = document.getElementById('caching-content');
  const button = document.getElementById('caching-send') as HTMLButtonElement | null;
  const address = content?.getAttribute('data-address');
  if (!button || !address) return;

  button.addEventListener('click', function () { send(button, address); });
  send(button, address);
}

async function send(button: HTMLButtonElement, address: string) {
  const rows = document.getElementById('caching-rows')!;
  const summary = document.getElementById('caching-result')!;
  button.disabled = true;
  try {
    const start = performance.now();
    // no-store keeps the browser's own cache out of the way.
    const res = await fetch(address, { cache: 'no-store' });
    const body = await res.json();
    const time = Math.round(performance.now() - start);
    if (body.state !== 'complete') throw new Error(body.error?.message || 'HTTP ' + res.status);

    const status = res.headers.get('CF-Cache-Status');
    const cdn = status === null ? undefined : ANSWERED_BY[status];
    const age = res.headers.get('Age');
    rows.insertAdjacentHTML('afterbegin',
      '<tr>' +
        '<td><span class="badge ' + (cdn ? 'badge-complete' : 'badge-info') + '">' +
          (cdn || 'API') + '</span> ' + escapeHtml(status || 'no CDN') + '</td>' +
        '<td>' + (age === null ? '–' : escapeHtml(age) + ' s') + '</td>' +
        '<td>' + time + ' ms</td>' +
        '<td><code>' + escapeHtml(String(body.requestId).slice(0, 8)) + '</code></td>' +
      '</tr>');
    summary.textContent = body.result.total + ' titles: ' +
      Object.entries(body.result.byType).map(function ([type, count]) { return count + ' ' + type; }).join(', ');
  } catch (err) {
    summary.textContent = 'The request failed: ' + (err instanceof Error ? err.message : String(err));
  } finally {
    button.disabled = false;
  }
}
