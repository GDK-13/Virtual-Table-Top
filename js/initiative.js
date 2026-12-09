// initiative.js — lista de iniciativa com ordem, turno e rodada
import { App } from './util.js';

export class Initiative {
  data() { return App.state.isHost ? App.state.scene().initiative : App.state.view.initiative; }

  gmAdd(tokenIds) {
    const sc = App.state.scene();
    for (const id of tokenIds) {
      if (!sc.initiative.list.find(e => e.tokenId === id)) {
        const t = sc.tokens.find(x => x.id === id);
        sc.initiative.list.push({ tokenId: id, name: t?.name || '?', value: 0, hidden: t?.visibility === 'hidden' });
      }
    }
    this.sort();
    this.push();
  }
  gmRemove(tokenIds) {
    const ini = this.data();
    ini.list = ini.list.filter(e => !tokenIds.includes(e.tokenId));
    if (ini.current >= ini.list.length) ini.current = ini.list.length - 1;
    this.push();
  }
  gmSetValue(tokenId, value) {
    const e = this.data().list.find(x => x.tokenId === tokenId);
    if (e) { e.value = +value || 0; this.sort(); this.push(); }
  }
  gmRollAll() {
    const sc = App.state.scene();
    for (const e of sc.initiative.list) {
      const r = App.dice.rollFor('1d20', 'Iniciativa', 'gm', 'self');
      e.value = r.total;
    }
    this.sort(); this.push();
  }
  gmClear() { const d = this.data(); d.list = []; d.current = -1; d.round = 0; this.push(); }
  next() {
    const d = this.data();
    if (!d.list.length) return;
    if (d.current >= d.list.length - 1) { d.current = 0; d.round++; }
    else d.current++;
    this.push();
  }
  prev() {
    const d = this.data();
    if (!d.list.length) return;
    if (d.current <= 0) { d.current = d.list.length - 1; d.round = Math.max(0, d.round - 1); }
    else d.current--;
    this.push();
  }
  sort() {
    const d = this.data();
    d.list.sort((a, b) => (b.value || 0) - (a.value || 0));
  }
  push() {
    App.state.markDirty();
    const d = this.data();
    // jogadores veem a ordem, mas não os valores dos tokens ocultos
    const safe = { list: d.list.map(e => ({ ...e, value: e.hidden ? null : e.value, name: e.hidden ? '?' : e.name })), current: d.current, round: d.round };
    App.state.broadcast({ k: 'initiative.update', initiative: safe });
    App.ui?.refreshInitiative();
    App.render?.dirty();
  }
}
