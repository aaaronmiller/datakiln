/** Routes for the practice pages. They need no network and no account. */
import { practiceAnswer } from '@datakiln/executor';
import { Hono } from 'hono';
import { VIDEOS } from './fixtures.ts';
import { geminiApp } from './gemini.ts';
import { escapeHtml, practicePage } from './shell.ts';
import { youtubeWatch } from './youtube.ts';

export const practice = new Hono();

practice.get('/', (c) => {
  const videos = Object.values(VIDEOS)
    .map((v) => `<li><a href="/practice/youtube/watch?v=${v.id}">${escapeHtml(v.title)}</a> <span>(${v.segments.length} transcript lines${v.layout === 'modern' ? '; newer transcript markup' : ''}${v.consent ? '; opens with a cookie notice' : ''})</span></li>`)
    .join('');
  return c.html(
    practicePage({
      title: 'DataKiln practice pages',
      site: 'Index of the',
      head: 'main { max-width: 760px; margin: 0 auto; padding: 32px 16px; } li { margin: 8px 0; } li span { color: var(--dim); font-size: 14px; } code { color: var(--glaze); }',
      body: `<main><h1>Practice pages</h1><p>Local stand-ins for the sites the reference workflows drive. Run a workflow with the <strong>practice</strong> selector profile and its page steps come here instead of the live site.</p>
<h2>Video site</h2><ul>${videos}</ul>
<h2>Assistant chat</h2><ul><li><a href="/practice/gemini/app">Chat with a research mode</a> <span>(add <code>?slow=1</code> for slower answers)</span></li></ul>
<h2>Access barrier</h2><ul><li><a href="/practice/challenge">A page that refuses automated access</a> <span>(runs stop here as blocked)</span></li></ul></main>`,
    }),
  );
});

practice.get('/youtube', (c) => c.redirect('/practice/youtube/watch'));
practice.get('/youtube/watch', (c) => c.html(youtubeWatch(new URL(c.req.url))));
practice.get('/gemini', (c) => c.redirect('/practice/gemini/app'));
practice.get('/gemini/app', (c) => c.html(geminiApp()));

practice.post('/gemini/api/answer', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { prompt?: unknown; mode?: unknown };
  const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 200_000) : '';
  const answer = practiceAnswer(prompt, { mode: body.mode === 'research' ? 'research' : 'answer' });
  return c.json({ markdown: answer.text });
});

practice.get('/challenge', (c) =>
  c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Just a moment...</title><style>body{font:16px system-ui;background:#16130f;color:#ece4d8;display:grid;place-items:center;min-height:100vh;margin:0}form{max-width:420px;padding:24px;border:1px solid #3a3128;border-radius:12px}</style></head><body><form id="challenge-form" action="/practice/challenge" method="get"><h1>Checking your browser</h1><p>This practice page stands in for an automated-access challenge. DataKiln reports it and stops; it never tries to pass one.</p></form></body></html>`,
    403,
  ),
);
