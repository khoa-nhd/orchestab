import type { AppState, PanelRef } from '../../src/core/types';

function fail(message: string): never {
  throw new Error(`Invariant violated: ${message}`);
}

export function checkInvariants(s: AppState): void {
  const wsIds = Object.keys(s.workspaces);
  if (s.workspaceOrder.length !== wsIds.length || new Set(s.workspaceOrder).size !== wsIds.length
    || !s.workspaceOrder.every((id) => s.workspaces[id])) {
    fail(`workspaceOrder [${s.workspaceOrder}] does not match workspaces [${wsIds}]`);
  }
  if (!s.workspaces[s.activeWorkspaceId]) fail(`activeWorkspaceId ${s.activeWorkspaceId} is not a workspace`);

  const inGroup = new Map<string, number>();
  for (const g of Object.values(s.groups)) {
    if (!s.workspaces[g.workspaceId]) fail(`group ${g.id} points at missing workspace ${g.workspaceId}`);
    for (const tid of g.tabIds) {
      const t = s.tabs[tid];
      if (!t) fail(`group ${g.id} lists missing tab ${tid}`);
      if (t.groupId !== g.id) fail(`tab ${tid} is in group ${g.id} but has groupId ${t.groupId}`);
      if (t.status === 'inactive') fail(`inactive tab ${tid} is in group ${g.id}`);
      inGroup.set(tid, (inGroup.get(tid) ?? 0) + 1);
    }
  }
  const inInactive = new Map<string, number>();
  for (const ws of Object.values(s.workspaces)) {
    const ung = s.groups[ws.ungroupedId];
    if (!ung || ung.kind !== 'ungrouped' || ung.workspaceId !== ws.id) fail(`workspace ${ws.id} has no valid Ungrouped group`);
    for (const tid of ws.inactiveTabIds) {
      const t = s.tabs[tid];
      if (!t) fail(`workspace ${ws.id} lists missing inactive tab ${tid}`);
      if (t.status !== 'inactive') fail(`tab ${tid} is in inactiveTabIds but has status ${t.status}`);
      inInactive.set(tid, (inInactive.get(tid) ?? 0) + 1);
    }
  }
  for (const t of Object.values(s.tabs)) {
    if (t.status === 'inactive') {
      if (inInactive.get(t.id) !== 1) fail(`inactive tab ${t.id} is in ${inInactive.get(t.id) ?? 0} inactiveTabIds lists`);
      if (inGroup.has(t.id)) fail(`inactive tab ${t.id} is also in a group`);
    } else if (inGroup.get(t.id) !== 1) {
      fail(`tab ${t.id} is in ${inGroup.get(t.id) ?? 0} groups`);
    }
  }

  const cell = (ref: PanelRef) => `${ref.kind}:${ref.id}`;
  const onBoard = new Map<string, number>();
  for (const ws of Object.values(s.workspaces)) {
    for (const name of ['tabs', 'frequent'] as const) {
      const board = ws.boards[name];
      if (board.length !== s.settings.columns) {
        fail(`workspace ${ws.id} ${name} board has ${board.length} columns, expected ${s.settings.columns}`);
      }
      for (const col of board) {
        for (const ref of col) {
          onBoard.set(cell(ref), (onBoard.get(cell(ref)) ?? 0) + 1);
          if (ref.kind === 'group') {
            const g = s.groups[ref.id];
            if (!g) fail(`board references missing group ${ref.id}`);
            if (g.workspaceId !== ws.id) fail(`group ${ref.id} is on workspace ${ws.id} but belongs to ${g.workspaceId}`);
            if (name !== 'tabs') fail(`group ${ref.id} is on the ${name} board`);
          } else {
            const w = s.widgets[ref.id];
            if (!w) fail(`board references missing widget ${ref.id}`);
            if (w.kind !== ref.kind) fail(`widget ${ref.id} is ${w.kind} but referenced as ${ref.kind}`);
            if (w.workspaceId !== ws.id) fail(`widget ${ref.id} is on workspace ${ws.id} but belongs to ${w.workspaceId}`);
            if (ref.kind === 'links' && name !== 'frequent') fail(`links widget ${ref.id} is on the ${name} board`);
          }
        }
      }
    }
  }
  for (const g of Object.values(s.groups)) {
    if (onBoard.get(`group:${g.id}`) !== 1) fail(`group ${g.id} is on ${onBoard.get(`group:${g.id}`) ?? 0} board cells`);
  }
  for (const w of Object.values(s.widgets)) {
    if (onBoard.get(`${w.kind}:${w.id}`) !== 1) fail(`widget ${w.id} is on ${onBoard.get(`${w.kind}:${w.id}`) ?? 0} board cells`);
  }
}
