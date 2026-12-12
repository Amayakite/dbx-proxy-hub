'use strict';
const $ = (id) => document.getElementById(id);
const api = window.dbxPlugin;
let zh = !api?.locale || api.locale.toLowerCase().startsWith('zh');
const t = (cn, en) => (zh ? cn : en);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
let data = { state: { revision: 0, nodes: [], routes: [], feeds: [] }, status: {} };
let tab = 'connect',
  action,
  timer,
  busy = false,
  offline = false;
const kinds = {
  socks: 'SOCKS5',
  http: 'HTTP CONNECT',
  hysteria2: 'Hysteria 2',
  shadowsocks: 'Shadowsocks',
  vless: 'VLESS',
  vmess: 'VMess',
  trojan: 'Trojan',
  tuic: 'TUIC',
  anytls: 'AnyTLS',
  wireguard: 'WireGuard',
};
function toast(msg) {
  clearTimeout(timer);
  $('toast').textContent = msg;
  $('toast').hidden = false;
  timer = setTimeout(() => ($('toast').hidden = true), 5000);
}
function btn(cmd, label, id = '', style = '') {
  return (
    '<button type="button" class="' +
    style +
    '" data-cmd="' +
    cmd +
    '" data-id="' +
    esc(id) +
    '">' +
    esc(label) +
    '</button>'
  );
}
function option(value, label, selected) {
  return (
    '<option value="' +
    esc(value) +
    '" ' +
    (value === selected ? 'selected' : '') +
    '>' +
    esc(label) +
    '</option>'
  );
}
function field(key, label, value = '', type = 'text', extra = '') {
  return (
    '<label>' +
    esc(label) +
    '<input name="' +
    key +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" autocomplete="' +
    (type === 'password' ? 'new-password' : 'off') +
    '" ' +
    extra +
    '></label>'
  );
}
function check(key, label, value) {
  return (
    '<label><input type="checkbox" name="' +
    key +
    '" ' +
    (value ? 'checked' : '') +
    '> ' +
    esc(label) +
    '</label>'
  );
}
const messages = [
  [/shortcut changed/i, '记录已变动，请刷新后再试。'],
  [/choose an allowed route target/i, '请核对连接名称、类型和允许的地址，连接名称最长 160 字节。'],
  [/configuration changed/i, '配置已被更新，请关闭编辑框，刷新后重试。'],
  [/re-enter/i, '更改代理地址、身份或传输方式后，请重新输入相关凭据。'],
  [/missing, repeated or referenced/i, '节点缺失、重复或仍被线路使用。请先检查关联线路。'],
  [
    /HTTPS subscription unreachable/i,
    '订阅获取失败。请确认地址能从服务器访问，使用公网 HTTPS，证书有效且无需跳转。',
  ],
  [/subscription changed a referenced/i, '更新会移除已引用的节点，或超过数量上限，已保留原配置。'],
  [/no supported nodes/i, '没有可用的节点，请检查分享链接、TLS 和传输协议。'],
  [/enter username and password together/i, '用户名和密码需要同时填写或同时留空。'],
  [/missing node credential/i, '请填写该协议需要的密码、UUID 或私钥。'],
  [/port (\d+) is already in use/i, '本地端口已被占用，请换一个端口。'],
  [/unique port/i, '请填写线路名称，端口在 1024 到 65535 之间，且不能重复。'],
  [/exact database host/i, '每行填一个主机和端口，例如 db.example.org:3306，IPv6 地址请加方括号。'],
  [/sing-box is missing/i, '当前找不到 sing-box，可以先保存停用的线路。'],
  [/sing-box rejected/i, 'sing-box 校验失败，请检查代理参数、链路顺序和内核版本。'],
  [/companion offline/i, '常驻服务离线，请检查共享目录和容器状态。'],
  [/QUIC hop/i, '下一跳需要 UDP，请更换前一跳的 HTTP 代理。'],
  [/WireGuard as a single/i, '当前 WireGuard 仅支持单跳。'],
  [/target refused|closed before greeting/i, '目标连接失败，请检查代理认证、代理链和数据库端口。'],
];
function errorText(e) {
  const message = (e?.message || String(e)).slice(0, 320);
  return zh ? messages.find(([pattern]) => pattern.test(message))?.[1] || message : message;
}
function markOffline(e) {
  offline = true;
  $('warning').hidden = false;
  $('warning').textContent = t('无法更新实时状态。', 'Status unavailable. ') + errorText(e);
  document.querySelectorAll('.badge.good').forEach((item) => {
    item.className = 'badge warn';
    item.textContent = t('状态未知', 'Unknown');
  });
}
async function invoke(method, params = {}) {
  const input = { revision: data.state.revision, ...params };
  const payload = ['node', 'import', 'feed', 'shortcut', 'forget'].includes(method)
    ? { credentials: input }
    : input;
  return api.invoke('hub/' + method, payload, { timeoutMs: 60000 });
}
function normalize(resp) {
  for (const key of ['nodes', 'routes', 'feeds']) resp.state[key] ??= [];
  data = resp;
  offline = false;
}
async function reload() {
  try {
    normalize(await invoke('list'));
    render();
  } catch (e) {
    markOffline(e);
  }
}
async function mutate(method, params) {
  const resp = await invoke(method, params);
  normalize(resp);
  render();
  toast(
    resp.skipped
      ? t(
          '已保存，跳过不支持或重名节点 ' + resp.skipped + ' 个',
          'Saved. Skipped unsupported or duplicate nodes: ' + resp.skipped,
        )
      : t('已保存', 'Saved'),
  );
}
/* CONNECTION-FLOW */
function render() {
  const s = data.state;
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  $('lang').textContent = zh ? 'EN' : '中文';
  $('guide').textContent = t('接入指南', 'Setup');
  $('refresh').title = t('刷新状态', 'Refresh status');
  $('refresh').setAttribute('aria-label', $('refresh').title);
  $('cancel').setAttribute('aria-label', t('关闭', 'Close'));
  $('mode').textContent =
    (data.mode === 'companion'
      ? t('常驻服务 · 关闭工作台后仍可用', 'Companion · always on')
      : t('本地模式 · 依赖插件进程', 'Local · plugin must stay active')) +
    '  ·  v' +
    data.version;
  $('warning').hidden = data.engine;
  $('warning').textContent = t(
    '未找到 sing-box。请在 DBX 主机安装内核，或按接入指南启动常驻服务。可以先导入节点和保存停用的线路。',
    'sing-box not found. Install the engine on the DBX host or start the companion. You can save nodes and disabled routes now.',
  );
  $('tabs').innerHTML =
    '<button data-tab="connect" aria-current="' +
    (tab === 'connect') +
    '">' +
    t('配置连接代理', 'Connect via proxy') +
    '</button>' +
    [
      ['routes', t('项目线路', 'Routes')],
      ['nodes', t('代理节点', 'Nodes')],
      ['feeds', t('订阅', 'Subscriptions')],
    ]
      .map(
        ([key, label]) =>
          '<button data-tab="' +
          key +
          '" aria-current="' +
          (key === tab) +
          '">' +
          label +
          '<span>' +
          s[key].length +
          '</span></button>',
      )
      .join('');
  const main = $('content');
  if (tab === 'connect') {
    drawConnection(main);
    return;
  }
  if (tab === 'routes') {
    main.innerHTML =
      '<div class="line"><h2>' +
      t('项目线路', 'Project routes') +
      '</h2>' +
      btn('route', t('＋ 新建线路', '＋ New route'), '', 'primary') +
      '</div><p class="muted">' +
      t(
        '每条线路有独立的 SOCKS5 端口。修改节点后，已绑定的数据库下次连接时会使用新线路。',
        'Each route has a stable SOCKS5 port. Reconnect the database to apply a changed route.',
      ) +
      '</p>' +
      (s.routes.length
        ? s.routes.map(routeCard).join('')
        : '<div class="empty"><h3>' +
          t('连接你的第一个项目', 'Connect your first project') +
          '</h3><p>' +
          t(
            '先添加一个代理节点，再指定数据库地址。你可以把同一条线路用于多个数据库。',
            'Add a node and specify the allowed databases. Several connections can use one route.',
          ) +
          '</p>' +
          btn(
            s.nodes.length ? 'route' : 'node',
            s.nodes.length ? t('创建线路', 'Create route') : t('添加节点', 'Add node'),
            '',
            'primary',
          ) +
          ' ' +
          btn('import', t('导入分享链接', 'Import links')) +
          '</div>');
  } else if (tab === 'nodes') {
    main.innerHTML =
      '<div class="line"><h2>' +
      t('代理节点', 'Proxy nodes') +
      '</h2><div class="actions">' +
      btn('import', t('批量导入', 'Import')) +
      btn('node', t('＋ 添加节点', '＋ New node'), '', 'primary') +
      '</div></div><input type="search" id="search" aria-label="Search" placeholder="' +
      t('搜索节点、协议或主机', 'Search name, protocol or host') +
      '"><div id="nodeList"></div>';
    $('search').oninput = drawNodes;
    drawNodes();
  } else {
    main.innerHTML =
      '<div class="line"><h2>' +
      t('订阅源', 'Subscriptions') +
      '</h2>' +
      btn('feed', t('＋ 添加订阅', '＋ Add feed'), '', 'primary') +
      '</div><p class="muted">' +
      t(
        '支持 HTTPS 上的 Clash YAML 和分享链接列表。按名称与协议匹配节点，更新失败时保留上一次配置。',
        'HTTPS Clash YAML and link lists. Nodes match by name and protocol. Failed updates keep the previous configuration.',
      ) +
      '</p>' +
      (s.feeds.length
        ? s.feeds
            .map(
              (f) =>
                '<div class="row"><div><h3>' +
                esc(f.name) +
                '</h3><small>' +
                s.nodes.filter((n) => n.source === f.id).length +
                t(' 个节点 · ', ' nodes · ') +
                (f.hours ? f.hours + ' h' : t('手动更新', 'Manual')) +
                ' · ' +
                esc(new Date(f.updated).toLocaleString()) +
                '</small>' +
                (f.error ? '<p class="failed">' + esc(f.error) + '</p>' : '') +
                '</div><div class="actions">' +
                btn('refresh', t('立即更新', 'Sync'), f.id) +
                btn('feed', t('编辑', 'Edit'), f.id) +
                btn('deleteFeed', t('删除', 'Delete'), f.id, 'danger') +
                '</div></div>',
            )
            .join('')
        : '<div class="empty">' +
          t(
            '还没有订阅。也可在节点页粘贴离线配置。',
            'No feeds yet. You can import offline configurations under Nodes.',
          ) +
          '</div>');
  }
}
function drawNodes() {
  const s = data.state,
    term = $('search').value.toLowerCase();
  $('nodeList').innerHTML =
    s.nodes
      .filter((n) => [n.name, n.kind, n.host, kinds[n.kind]].join(' ').toLowerCase().includes(term))
      .map(
        (n) =>
          '<div class="row"><div><h3>' +
          esc(n.name) +
          '</h3><small>' +
          esc(kinds[n.kind]) +
          ' · ' +
          esc(n.host) +
          ':' +
          n.port +
          ' · ' +
          esc(s.feeds.find((f) => f.id === n.source)?.name || t('手动', 'Manual')) +
          '</small></div><div class="actions">' +
          btn('use', t('创建线路', 'Route'), n.id) +
          (n.source
            ? ''
            : btn('node', t('编辑', 'Edit'), n.id) + btn('deleteNode', t('删除', 'Delete'), n.id, 'danger')) +
          '</div></div>',
      )
      .join('') || '<div class="empty">' + t('暂无匹配的节点', 'No matching nodes') + '</div>';
}
function routeCard(r) {
  const status = data.status[r.id],
    live = status === 'listening';
  const label = live
    ? t('监听中', 'Listening')
    : status === 'retrying'
      ? t('恢复中', 'Retrying')
      : t('已停用', 'Disabled');
  return (
    '<article class="panel" data-route="' +
    esc(r.id) +
    '"><div class="line"><div class="actions"><h3>' +
    esc(r.name) +
    '</h3><span class="badge ' +
    (live ? 'good' : r.enabled ? 'warn' : '') +
    '">' +
    label +
    '</span></div><div class="actions">' +
    btn('toggle', r.enabled ? t('停用', 'Disable') : t('启用', 'Enable'), r.id) +
    btn('route', t('编辑', 'Edit'), r.id) +
    btn('deleteRoute', t('删除', 'Delete'), r.id, 'quiet danger') +
    '</div></div>' +
    '<div class="flow"><code>127.0.0.1:' +
    r.port +
    '</code>' +
    btn('copy', t('复制', 'Copy'), r.id, 'quiet') +
    r.chain
      .map((id) => {
        const node = data.state.nodes.find((n) => n.id === id);
        const label = node?.kind === 'http' && node?.tls ? 'HTTPS' : kinds[node?.kind];
        return '→ <span class="hop">' + esc(node?.name) + ' <small>' + esc(label) + '</small></span>';
      })
      .join('') +
    ' → ' +
    r.targets.length +
    t(' 个目标', ' targets') +
    '</div>' +
    '<div class="tests"><select aria-label="Database">' +
    r.targets.map((x) => option(x, x)).join('') +
    '</select>' +
    (live ? btn('test', t('测试目标', 'Test target'), r.id, 'primary') : '') +
    btn('setup', t('接入 DBX', 'Connect DBX'), r.id) +
    '<span class="result"></span></div></article>'
  );
}
function show(title, html, submit, cta = t('保存', 'Save')) {
  $('err').textContent = '';
  $('title').textContent = title;
  $('fields').innerHTML = html;
  $('save').hidden = !submit;
  $('back').textContent = submit ? t('取消', 'Cancel') : t('关闭', 'Close');
  $('save').textContent = cta;
  action = submit;
  $('modal').showModal();
}
function guide(r) {
  show(
    t('接入 DBX', 'DBX setup'),
    (r
      ? '<p><strong>' + esc(r.name) + '</strong> · SOCKS5 · <code>127.0.0.1:' + r.port + '</code></p>'
      : '') +
      '<ol><li>' +
      t(
        '已有档案可直接复用。需要新档案时，在「设置 → 隧道维护」新增代理，类型选 SOCKS5。',
        'In Settings → Tunnels create a shared SOCKS5 proxy.',
      ) +
      '</li><li>' +
      t('主机填', 'Host') +
      ' <code>127.0.0.1</code> · ' +
      t('端口填', 'Port') +
      ' <code>' +
      esc(r?.port || t('线路端口', 'route port')) +
      '</code> ' +
      t('，用户名和密码留空。', 'with no username or password.') +
      '</li><li>' +
      t(
        '在新建或编辑连接的「隧道/代理」中添加「代理」层，选择对应的「隧道档案」。也可以选「自定义（仅此连接）」并填写上面的 SOCKS5 地址。数据库主机和端口需与允许目标一致。',
        'Edit your database connection, select the profile under Tunnel/Proxy, and use the exact allowed target.',
      ) +
      '</li><li>' +
      t(
        '先测试连接，再保存并重连。MCP 请使用常驻服务和同一个 DBX Web 后端。',
        'Test, save, then reconnect. For MCP use the companion and the same DBX Web backend.',
      ) +
      '</li></ol><p class="note">' +
      t(
        '监听中仅表示本地端口已打开。目标测试不发送数据库账号和密码，完整验证请用 DBX 测试连接。',
        'Listening means the local port is open. Probes send no database credentials. Verify login in DBX.',
      ) +
      '</p>',
  );
}
function nodeForm(n = {}, onAdded) {
  const kind = n.kind || 'socks';
  show(
    n.id ? t('编辑节点', 'Edit node') : t('添加节点', 'New node'),
    field('name', t('节点名', 'Node name'), n.name, 'text', 'required maxlength="80"') +
      '<label>' +
      t('协议', 'Protocol') +
      '<select name="kind">' +
      Object.entries(kinds)
        .map(([k, l]) => option(k, l, kind))
        .join('') +
      '</select></label><div class="two">' +
      field('host', t('代理主机', 'Proxy host'), n.host, 'text', 'required placeholder="proxy.example.org"') +
      field('port', t('端口', 'Port'), n.port || 1080, 'number', 'required min="1" max="65535"') +
      '</div><div id="protocol"></div>',
    async (fd) => {
      const node = Object.fromEntries(fd);
      node.id = n.id || '';
      node.port = Number(node.port);
      node.tls = fd.has('tls');
      delete node.clearSecret;
      delete node.clearObfs;
      await mutate('node', { node, clearSecret: fd.has('clearSecret'), clearObfs: fd.has('clearObfs') });
      if (onAdded) onAdded(data.state.nodes.at(-1));
      else tab = 'nodes';
      render();
    },
    onAdded ? t('保存节点并加入草稿', 'Save node and add to draft') : t('保存', 'Save'),
  );
  const choice = $('editor').elements.kind;
  function custom() {
    const k = choice.value,
      v = k === kind ? n : {},
      wg = k === 'wireguard',
      plain = ['http', 'socks'].includes(k),
      v2 = ['vmess', 'vless', 'trojan'].includes(k);
    const optional = n.id && k === kind ? t('留空保留原值', 'Leave blank to keep') : '';
    const extra = {
      shadowsocks: t('加密方法', 'Cipher'),
      wireguard: t('对端公钥', 'Peer public key'),
      tuic: t('拥塞控制', 'Congestion control'),
      vless: 'Flow',
      vmess: t('加密方式', 'Security'),
    };
    $('protocol').innerHTML =
      (plain
        ? field('user', t('用户名（可选）', 'Username (optional)'), v.user)
        : k === 'tuic'
          ? field('user', 'UUID', '', 'password', 'placeholder="' + optional + '"')
          : '') +
      field(
        'secret',
        wg ? t('私钥', 'Private key') : ['vless', 'vmess'].includes(k) ? 'UUID' : t('密码', 'Password'),
        '',
        'password',
        'placeholder="' + optional + '"',
      ) +
      (n.id && plain ? check('clearSecret', t('清空已存密码', 'Clear saved password')) : '') +
      (extra[k] ? field('extra', extra[k], v.extra) : '') +
      (wg ? field('address', t('本地 CIDR，逗号分隔', 'Local CIDRs, comma-separated'), v.address) : '') +
      (wg || k === 'hysteria2'
        ? field(
            'obfs',
            wg
              ? t('预共享密钥', 'Pre-shared key')
              : t('Salamander 混淆密码（可选）', 'Salamander password (optional)'),
            '',
            'password',
            'placeholder="' + optional + '"',
          ) + (n.id ? check('clearObfs', t('清空这一项', 'Clear saved value')) : '')
        : '') +
      (['http', 'vless', 'vmess'].includes(k) ? check('tls', t('启用 TLS', 'Enable TLS'), v.tls) : '') +
      (!['wireguard', 'shadowsocks', 'socks'].includes(k)
        ? field('sni', t('TLS 服务器名（SNI）', 'TLS server name (SNI)'), v.sni) +
          field('alpn', t('ALPN（可选，逗号分隔）', 'ALPN (optional, comma-separated)'), v.alpn)
        : '') +
      (v2
        ? '<label>' +
          t('传输协议', 'Transport') +
          '<select name="transport">' +
          ['tcp', 'ws', 'grpc'].map((x) => option(x, x, v.transport)).join('') +
          '</select></label>' +
          field('path', t('WS 路径 / gRPC 服务名', 'WS path / gRPC service'), v.path) +
          field('authority', 'WS Host', v.authority)
        : '');
  }
  let previous = kind;
  const defaults = { socks: 1080, http: 8080, shadowsocks: 8388, wireguard: 51820 };
  choice.onchange = () => {
    const port = $('editor').elements.port;
    if (!n.id && Number(port.value) === (defaults[previous] || 443))
      port.value = defaults[choice.value] || 443;
    previous = choice.value;
    custom();
  };
  custom();
}
function routeForm(r = {}, initial) {
  if (!data.state.nodes.length) {
    nodeForm();
    return;
  }
  let port = 17801;
  while (data.state.routes.some((x) => x.port === port)) port++;
  show(
    r.id ? t('编辑线路', 'Edit route') : t('新建线路', 'New route'),
    '<div class="two">' +
      field('name', t('项目名', 'Project'), r.name, 'text', 'required') +
      field(
        'port',
        t('本地 SOCKS5 端口', 'Local SOCKS5 port'),
        r.port || port,
        'number',
        'required min="1024" max="65535"',
      ) +
      '</div><label>' +
      t('从 DBX 到数据库的顺序', 'Hops from DBX to database') +
      '</label><div id="hops"></div>' +
      btn('plus', t('＋ 增加一跳', '＋ Add hop')) +
      '<label>' +
      t('允许的数据库目标，每行一个', 'Allowed database targets, one per line') +
      '<textarea name="targets" required spellcheck="false" placeholder="db.example.org:3306">' +
      esc((r.targets || []).join('\n')) +
      '</textarea></label>' +
      check('enabled', t('启用线路', 'Enable route'), r.enabled ?? data.engine) +
      '<p class="muted">' +
      t(
        '仅转发以上 TCP 目标。使用主机名时，DBX 中也请填写相同主机名。上游协议需要支持下一跳的传输方式。',
        'Only these TCP destinations are allowed. Use the same host spelling in DBX. Each hop must support the next transport.',
      ) +
      '</p>',
    async (fd) => {
      await mutate('route', {
        route: {
          id: r.id || '',
          name: fd.get('name'),
          port: Number(fd.get('port')),
          targets: [...new Set(fd.get('targets').split(/\s+/).filter(Boolean))],
          chain: fd.getAll('hop'),
          enabled: fd.has('enabled'),
        },
      });
      tab = 'routes';
      render();
    },
  );
  function addHop(id) {
    if ($('hops').children.length >= 6) return;
    const row = document.createElement('div');
    row.className = 'hoprow';
    row.innerHTML =
      '<select name="hop" aria-label="Node">' +
      data.state.nodes
        .map((n) => option(n.id, n.name + ' · ' + kinds[n.kind] + ' · ' + n.host, id))
        .join('') +
      '</select>' +
      btn('up', '↑') +
      btn('minus', '−');
    row.querySelector('[data-cmd=up]').onclick = () => {
      if (row.previousElementSibling) row.parentElement.insertBefore(row, row.previousElementSibling);
    };
    row.querySelector('[data-cmd=minus]').onclick = () => {
      if ($('hops').children.length > 1) row.remove();
    };
    $('hops').append(row);
  }
  $('fields').querySelector('[data-cmd=plus]').onclick = () => addHop();
  (r.chain || [initial]).forEach(addHop);
}
function importForm(onImported) {
  show(
    t('导入节点', 'Import nodes'),
    '<label>' +
      t('粘贴分享链接、Base64 订阅内容或 Clash YAML', 'Paste share links, a base64 list, or Clash YAML') +
      '<textarea rows="8" name="text" required spellcheck="false" autocomplete="off" placeholder="hy2://…&#10;ss://…"></textarea></label><p class="muted">' +
      t(
        '每行一个链接。只导入节点，不执行订阅中的脚本或分流规则。不支持的参数或重名节点将跳过。',
        'One link per line. Scripts and routing rules are never executed. Unsupported entries and duplicate names are skipped.',
      ) +
      '</p>',
    async (fd) => {
      const prior = new Set(data.state.nodes.map((n) => n.id));
      await mutate('import', { text: fd.get('text') });
      if (onImported) onImported(data.state.nodes.filter((n) => !prior.has(n.id)));
      else tab = 'nodes';
      render();
    },
    onImported ? t('保存导入的代理', 'Save imported proxies') : t('导入', 'Import'),
  );
}
function feedForm(f = {}) {
  show(
    t('订阅设置', 'Feed settings'),
    field('name', t('名称', 'Name'), f.name, 'text', 'required') +
      field(
        'url',
        t('HTTPS 订阅地址', 'HTTPS feed URL'),
        '',
        'password',
        f.id
          ? 'placeholder="' + t('留空保留原地址', 'Leave blank to keep') + '"'
          : 'required placeholder="https://…"',
      ) +
      field(
        'hours',
        t('更新间隔（小时），0 为手动', 'Refresh interval in hours, 0 for manual'),
        f.hours ?? 0,
        'number',
        'required min="0" max="720"',
      ) +
      '<p class="note">' +
      t(
        '仅添加可信来源。订阅更新可能更换正在使用的服务器。仅允许公网 HTTPS 地址，不跟随跳转。',
        'Only add trusted sources. Updates may replace active proxy servers. Public HTTPS only, no redirects.',
      ) +
      '</p>',
    (fd) =>
      mutate('feed', {
        feed: { id: f.id || '', name: fd.get('name'), url: fd.get('url'), hours: Number(fd.get('hours')) },
      }),
    t('获取并保存', 'Fetch and save'),
  );
}
$('tabs').onclick = (e) => {
  const item = e.target.closest('[data-tab]');
  if (item && !busy) {
    tab = item.dataset.tab;
    render();
  }
};
$('content').onclick = async (e) => {
  const b = e.target.closest('button');
  if (!b || busy) return;
  const { cmd, id } = b.dataset,
    s = data.state,
    r = s.routes.find((x) => x.id === id),
    n = s.nodes.find((x) => x.id === id),
    f = s.feeds.find((x) => x.id === id);
  const box = b.closest('article'),
    result = box?.querySelector('.result');
  try {
    busy = true;
    b.disabled = true;
    if (cmd?.startsWith('link-')) {
      await connectAction(cmd, id);
      return;
    }
    switch (cmd) {
      case 'node':
        nodeForm(n);
        break;
      case 'route':
        routeForm(r);
        break;
      case 'use':
        routeForm({}, id);
        break;
      case 'import':
        importForm();
        break;
      case 'feed':
        feedForm(f);
        break;
      case 'setup':
        guide(r);
        break;
      case 'copy':
        await api.copy('127.0.0.1:' + r.port);
        toast(t('已复制 SOCKS5 地址', 'SOCKS5 endpoint copied'));
        break;
      case 'test': {
        const select = box.querySelector('select');
        select.disabled = true;
        result.className = 'result';
        result.textContent = t('测试中…', 'Testing…');
        try {
          const v = await invoke('test', { id, target: select.value });
          result.className = 'result ok';
          result.textContent =
            (v.mysql
              ? t('收到 MySQL 握手', 'MySQL greeting received')
              : t('SOCKS 请求已接受，未验证登录', 'SOCKS accepted, login unverified')) +
            ' · ' +
            v.ms +
            ' ms';
        } finally {
          select.disabled = false;
        }
        break;
      }
      case 'refresh':
        b.textContent = t('更新中…', 'Updating…');
        await mutate(cmd, { id });
        break;
      case 'toggle':
        if (r.enabled) {
          show(
            t('停用线路？', 'Disable route?'),
            '<p>' +
              t(
                '会中断这条线路正在使用的数据库会话。',
                'Active database sessions using this route will disconnect.',
              ) +
              '</p>',
            () => mutate('route', { route: { ...r, enabled: false } }),
            t('停用', 'Disable'),
          );
        } else await mutate('route', { route: { ...r, enabled: true } });
        break;
      default:
        if (cmd.startsWith('delete'))
          show(
            t('确认删除', 'Confirm deletion'),
            '<p>' +
              esc((r || n || f).name) +
              '</p><p>' +
              t(
                '删除正在使用的线路会断开会话。被引用的节点或订阅不能删除。',
                'Removing active routes breaks sessions. Referenced nodes or feeds cannot be deleted.',
              ) +
              '</p>',
            () => mutate(cmd, { id }),
            t('删除', 'Delete'),
          );
    }
  } catch (ex) {
    if (cmd === 'test') {
      result.className = 'result failed';
      result.textContent = errorText(ex);
    } else toast(errorText(ex));
  } finally {
    busy = false;
    b.disabled = false;
    if (cmd === 'refresh') b.textContent = t('立即更新', 'Sync');
  }
};
$('content').oninput = (e) => {
  if (tab === 'connect') onConnectionInput(e.target);
};
$('content').onchange = (e) => {
  if (tab === 'connect') {
    onConnectionChange(e.target);
    return;
  }
  e.target.closest('article')?.querySelector('.result')?.replaceChildren();
};
// Older DBX frames allow scripts but suppress the native submit event.
async function submitEditor() {
  if (!action || busy || !$('editor').reportValidity()) return;
  const fd = new FormData($('editor'));
  busy = true;
  $('save').disabled = true;
  $('err').textContent = '';
  try {
    await action(fd);
    $('modal').close();
  } catch (ex) {
    $('err').textContent = errorText(ex);
  } finally {
    busy = false;
    $('save').disabled = false;
  }
}
$('save').onclick = submitEditor;
$('editor').onsubmit = (e) => {
  e.preventDefault();
  submitEditor();
};
$('editor').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') {
    e.preventDefault();
    submitEditor();
  }
};
$('modal').onclose = () => {
  $('fields').replaceChildren();
  action = null;
};
$('cancel').onclick = $('back').onclick = () => {
  if (!busy) $('modal').close();
};
$('modal').oncancel = (e) => {
  if (busy) e.preventDefault();
};
$('guide').onclick = () => {
  const route = tab === 'connect' && routeById($('link-route')?.value);
  guide(route && route.targets.includes(connectionDraft.target) ? route : undefined);
};
$('lang').onclick = () => {
  zh = !zh;
  render();
};
$('refresh').onclick = async () => {
  if (!busy) {
    busy = true;
    try {
      await reload();
    } finally {
      busy = false;
    }
  }
};
(async () => {
  if (!api) {
    $('warning').hidden = false;
    $('warning').textContent = 'Open this workbench in DBX · 请在 DBX 中打开工作台';
    return;
  }
  await api.ready;
  enterConnection(api.context);
  api.onContext?.((ctx) => {
    if (enterConnection(ctx)) render();
  });
  zh = !api.locale || api.locale.toLowerCase().startsWith('zh');
  await reload();
  function refreshable() {
    return (
      !busy &&
      !$('modal').open &&
      (tab === 'routes' ||
        (tab === 'connect' && !connectionDraft?.editing && !$('link')?.contains(document.activeElement)))
    );
  }
  setInterval(async () => {
    if (!document.hidden && refreshable()) {
      try {
        const v = await invoke('list');
        if (
          refreshable() &&
          (offline ||
            v.state.revision !== data.state.revision ||
            JSON.stringify(v.status) !== JSON.stringify(data.status))
        ) {
          if (tab === 'connect') linkNotice('');
          normalize(v);
          render();
        }
      } catch (e) {
        markOffline(e);
      }
    }
  }, 15000);
})();
