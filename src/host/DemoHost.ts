import { apply, wasTakenIn } from '../core/apply';
import { createInitialState } from '../core/defaults';
import type { Remote } from '../core/suggest';
import type { Answer, AppState, Command, Ctx, GroupColor, View } from '../core/types';
import type { Host } from './Host';

const newId = () => crypto.randomUUID();

const GROUPS: { title: string; color: GroupColor; view: View; sites: [title: string, host: string][] }[] = [
  {
    title: 'Product', color: 'blue', view: { layout: 'list', size: 'M' },
    sites: [['Roadmap Q1', 'linear.app'], ['Design review', 'figma.com'], ['Biên bản họp tuần', 'docs.google.com'], ['', 'github.com']],
  },
  { title: 'Reading', color: 'orange', view: { layout: 'list', size: 'L' }, sites: [['Hacker News', 'news.ycombinator.com'], ['Đọc chậm', 'spiderum.com']] },
  { title: 'Tools', color: 'green', view: { layout: 'grid', size: 'M' }, sites: [['Gmail', 'mail.google.com'], ['Calendar', 'calendar.google.com'], ['Notion', 'notion.so']] },
  { title: 'Docs', color: 'purple', view: { layout: 'text', size: 'M' }, sites: [['React reference', 'react.dev'], ['MDN Web Docs', 'developer.mozilla.org']] },
  { title: 'Music', color: 'pink', view: { layout: 'icon', size: 'M' }, sites: [['Focus mix', 'youtube.com'], ['Spotify', 'open.spotify.com']] },
];

/** Keeps everything in memory, for `npm run dev` in an ordinary tab. Not part of any build. */
export class DemoHost implements Host {
  readonly mode = 'app';
  readonly ready = Promise.resolve();
  readonly currentWindowId = 1;
  private state: AppState;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.state = createInitialState(this.ctx());
    for (const { title, color, view, sites } of GROUPS) {
      const workspaceId = this.state.activeWorkspaceId;
      this.run({ type: 'createGroup', workspaceId, title, color });
      const group = Object.values(this.state.groups).find((g) => g.title === title)!;
      this.run({ type: 'updateGroup', id: group.id, patch: { view } });
      for (const [, host] of sites) this.run({ type: 'openUrl', url: `https://${host}/`, groupId: group.id });
      this.state.groups[group.id]!.tabIds.forEach((id, i) => {
        Object.assign(this.state.tabs[id]!, { title: sites[i]![0], windowId: i === 2 ? 2 : 1, status: i % 3 === 1 ? 'ghost' : 'open' });
      });
    }
  }

  getState = (): AppState => this.state;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async dispatch(command: Command): Promise<Answer> {
    const before = this.state;
    const notices = this.run(command);
    for (const listener of [...this.listeners]) listener();
    return wasTakenIn(before, this.state, command) ? { notices } : { notices, refused: true };
  }

  /** Canned entries that contain the query, so the sections show without network or history. */
  async suggest(query: string): Promise<Remote> {
    const q = query.trim();
    const now = Date.now();
    return {
      pages: [
        { url: `https://example.com/${encodeURIComponent(q)}`, title: `${q} - Example guide`, visitCount: 6, lastVisitTime: now - 3_600_000 },
        { url: `https://en.wikipedia.org/wiki/${encodeURIComponent(q)}`, title: `${q} - Wikipedia`, visitCount: 2, lastVisitTime: now - 86_400_000 },
      ],
      searches: [`${q} tutorial`],
      google: [`${q} meaning`, `${q} near me`, `${q} 2026`],
    };
  }

  faviconUrl = (url: string): string => `${new URL(url).origin}/favicon.ico`;

  private ctx(): Ctx {
    return { now: Date.now(), newId };
  }

  private run(command: Command): string[] {
    const { state, effects } = apply(this.state, command, this.ctx());
    this.state = state;
    return effects.flatMap((e) => (e.type === 'notice' ? [e.message] : []));
  }
}
