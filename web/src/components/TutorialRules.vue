<template>
  <dl class="tutorial-rules" aria-label="基本规则">
    <dt>怎样获胜</dt>
    <dd>三人一队。己方集齐 <b>5 个星杯</b>，或让对方士气降到 <b>0</b>，就获胜。宝石和水晶是团队星石，可用来合成星杯。</dd>

    <dt>轮到你时</dt>
    <dd>按座次轮流行动。每回合通常选一次主行动，可以攻击、施法，或选择购买、合成、提炼。</dd>

    <dt>怎样攻防</dt>
    <dd>打出攻击牌，选一名对手。对手可以承受、用<b>圣光</b>抵挡，或用同系攻击牌<b>应战</b>。应战后原攻击未命中，应战者再用该牌攻击原攻击者的一名队友。</dd>

    <dt>受伤后会怎样</dt>
    <dd>通常承受几点伤害就摸几张牌。2 点伤害用 1 点治疗抵御，最后只摸 1 张。超过手牌上限就弃掉多出的牌，通常每超 1 张，己方士气降 1。</dd>

    <dt>角色技能</dt>
    <dd>技能是角色自己的能力。先看<b>何时能用</b>，再看<b>会发生什么</b>。圣女能给队友治疗，神箭手能让攻击强制命中。</dd>
  </dl>
</template>

<style scoped>
.tutorial-rules {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-content: start;
  align-items: baseline;
  gap: 12px 16px;
  margin: 0;
  color: var(--sc-paper);
  font-size: 14px;
  line-height: 1.55;
}
dt { color: var(--sc-gold); font-weight: 700; }
dd { margin: 0; font-weight: 400; }
b { color: var(--sc-focus); font-weight: 600; }
@container stage (max-height: 520px) {
  .tutorial-rules { gap: 7px 12px; line-height: 1.45; }
}
@media (max-width: 550px) {
  .tutorial-rules { grid-template-columns: 1fr; gap: 2px; }
  dt:not(:first-child) { margin-top: 6px; }
}
</style>
