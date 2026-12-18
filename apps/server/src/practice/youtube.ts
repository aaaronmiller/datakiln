/**
 * A stand-in for a video watch page. Its markup follows the element names and
 * nesting that workflows target on the real site, in two generations of the
 * transcript panel, so selector alternatives and fallbacks can be exercised.
 */
import { type PracticeVideo, stamp, videoFor } from './fixtures.ts';
import { escapeHtml, practicePage } from './shell.ts';

const CSS = `
  ytd-app, ytd-watch-flexy, ytd-watch-metadata, ytd-text-inline-expander, ytd-video-description-transcript-section-renderer,
  ytd-engagement-panel-section-list-renderer, ytd-transcript-renderer, ytd-transcript-segment-list-renderer, ytd-transcript-segment-renderer,
  transcript-segment-view-model, ytd-channel-name, ytd-consent-bump-v2-lightbox, yt-formatted-string.block { display: block; }
  ytd-watch-flexy { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 24px; max-width: 1280px; margin: 0 auto; padding: 24px 16px; }
  @media (max-width: 900px) { ytd-watch-flexy { grid-template-columns: 1fr; } }
  .practice-player { aspect-ratio: 16 / 9; display: grid; place-items: center; border-radius: 12px; background: radial-gradient(circle at 30% 30%, #4a2c17, #1b1510 70%); border: 1px solid var(--line); color: var(--dim); font-size: 14px; }
  .practice-player span { font-size: 56px; color: var(--ember); display: block; text-align: center; }
  #title h1 { font-size: 22px; line-height: 1.25; margin: 16px 0 6px; }
  #owner { color: var(--dim); font-size: 14px; margin-bottom: 12px; }
  #owner a { color: inherit; text-decoration: none; font-weight: 600; }
  #description { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; font-size: 14px; }
  tp-yt-paper-button#expand { display: inline-block; margin-top: 6px; font-weight: 600; cursor: pointer; padding: 6px 0; min-height: 32px; }
  ytd-video-description-transcript-section-renderer { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
  ytd-video-description-transcript-section-renderer h2 { font-size: 15px; margin: 0 0 8px; }
  #primary-button button { background: transparent; border: 1px solid var(--dim); border-radius: 18px; padding: 8px 16px; min-height: 40px; }
  #primary-button button:hover { border-color: var(--ink); background: #2a231b; }
  ytd-engagement-panel-section-list-renderer { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .panel-title { padding: 12px 14px; font-weight: 600; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; }
  .panel-title button { background: none; border: 0; color: var(--dim); min-width: 40px; min-height: 40px; }
  #segments-container { max-height: 560px; overflow: auto; padding: 6px 0; }
  ytd-transcript-segment-renderer, transcript-segment-view-model { display: grid; grid-template-columns: 52px 1fr; gap: 10px; padding: 7px 14px; font-size: 14px; }
  ytd-transcript-segment-renderer:hover, transcript-segment-view-model:hover { background: #2a231b; }
  .segment-timestamp, .ytwTranscriptSegmentViewModelTimestamp { color: var(--glaze); font-variant-numeric: tabular-nums; }
  ytd-consent-bump-v2-lightbox { position: fixed; inset: 0; background: rgb(0 0 0 / 0.7); display: grid; place-items: center; z-index: 10; }
  .consent-card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 22px; max-width: 420px; }
  .consent-card button { margin: 14px 10px 0 0; padding: 9px 16px; border-radius: 18px; border: 1px solid var(--dim); background: transparent; min-height: 40px; }
`;

function segmentsHtml(video: PracticeVideo, modern: boolean): string {
  return video.segments
    .map(([at, text]) =>
      modern
        ? `<transcript-segment-view-model class="ytwTranscriptSegmentViewModelHost"><div class="ytwTranscriptSegmentViewModelTimestamp">${stamp(at)}</div><span class="yt-core-attributed-string" role="text">${escapeHtml(text)}</span></transcript-segment-view-model>`
        : `<ytd-transcript-segment-renderer><div class="segment-timestamp">${stamp(at)}</div><yt-formatted-string class="segment-text">${escapeHtml(text)}</yt-formatted-string></ytd-transcript-segment-renderer>`,
    )
    .join('\n');
}

export function youtubeWatch(url: URL): string {
  const video = videoFor(url.searchParams.get('v'));
  const modern = (url.searchParams.get('layout') ?? video.layout) === 'modern';
  const consent = url.searchParams.has('consent') ? url.searchParams.get('consent') === '1' : video.consent === true;
  const withTranscript = url.searchParams.get('transcript') !== 'none';

  const body = `
${consent ? `<ytd-consent-bump-v2-lightbox><div class="consent-card" role="dialog" aria-label="Before you continue"><strong>Before you continue</strong><p>This practice dialog stands in for a cookie notice.</p><button aria-label="Reject all">Reject all</button><button aria-label="Accept all">Accept all</button></div></ytd-consent-bump-v2-lightbox>` : ''}
<ytd-app>
  <ytd-watch-flexy video-id="${escapeHtml(video.id)}">
    <div id="primary">
      <div id="player" class="practice-player"><div><span aria-hidden="true">&#9654;</span>Practice video, ${stamp(video.segments.at(-1)?.[0] ?? 0)}</div></div>
      <ytd-watch-metadata>
        <div id="title"><h1><yt-formatted-string>${escapeHtml(video.title)}</yt-formatted-string></h1></div>
        <div id="owner"><ytd-channel-name id="channel-name"><a href="/practice/">${escapeHtml(video.channel)}</a></ytd-channel-name></div>
        <div id="description">
          <ytd-text-inline-expander id="description-inline-expander">
            <div id="snippet">${escapeHtml(video.description.slice(0, 70))}&hellip;</div>
            <tp-yt-paper-button id="expand" role="button" tabindex="0" aria-expanded="false">...more</tp-yt-paper-button>
            <div id="expanded" hidden>
              <p>${escapeHtml(video.description)}</p>
              ${withTranscript ? `<ytd-video-description-transcript-section-renderer><h2>Transcript</h2><p>Follow along using the transcript.</p><div id="primary-button"><button aria-label="Show transcript">Show transcript</button></div></ytd-video-description-transcript-section-renderer>` : ''}
            </div>
          </ytd-text-inline-expander>
        </div>
      </ytd-watch-metadata>
    </div>
    <div id="secondary">
      <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" hidden>
        <div class="panel-title"><span>Transcript</span><button aria-label="Close transcript">&#10005;</button></div>
        <ytd-transcript-renderer><ytd-transcript-segment-list-renderer><div id="segments-container"></div></ytd-transcript-segment-list-renderer></ytd-transcript-renderer>
      </ytd-engagement-panel-section-list-renderer>
    </div>
  </ytd-watch-flexy>
</ytd-app>
<template id="segments-source">${segmentsHtml(video, modern)}</template>`;

  const script = `
const expand = document.querySelector('tp-yt-paper-button#expand');
const expanded = document.getElementById('expanded');
const open = () => { expanded.hidden = false; expand.hidden = true; expand.setAttribute('aria-expanded', 'true'); };
expand.addEventListener('click', open);
expand.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
const panel = document.querySelector('ytd-engagement-panel-section-list-renderer');
const show = document.querySelector('#primary-button button');
if (show) show.addEventListener('click', () => {
  panel.hidden = false;
  panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  const container = document.getElementById('segments-container');
  if (container.childElementCount > 0) return;
  // The panel fills a little after it opens, as the real one does.
  const rows = [...document.getElementById('segments-source').content.children];
  let i = 0;
  const add = () => { for (let n = 0; n < 6 && i < rows.length; n++) container.appendChild(rows[i++].cloneNode(true)); if (i < rows.length) setTimeout(add, 60); };
  setTimeout(add, 250);
});
panel.querySelector('.panel-title button').addEventListener('click', () => { panel.hidden = true; });
const lightbox = document.querySelector('ytd-consent-bump-v2-lightbox');
if (lightbox) lightbox.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => lightbox.remove()));
`;
  return practicePage({ title: `${video.title} - Practice video site`, site: 'Video site', head: CSS, body, script });
}
