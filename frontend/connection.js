// Host-supplied connection identity is only used in this tab. Never send the
// connection ID, connection name or DBX credentials in the route RPC.
let connectionDraft = null;
function startDraft(ctx) {
  const c =
    typeof ctx?.id === 'string' && ctx.id && typeof ctx.name === 'string' && typeof ctx.dbType === 'string'
      ? ctx
      : null;
  return {
    id: c?.id || '',
    title: c?.name || '',
    driver: c?.dbType || '',
    target: '',
    preset: false,
    initialPick: !!c,
    byTarget: false,
    routeId: '',
    editing: false,
    chain: [],
    port: '',
    name: '',
    feedback: '',
    failed: false,
  };
}
function enterConnection(ctx) {
  const next = startDraft(ctx);
  if (connectionDraft?.id && next.id === connectionDraft.id) {
    connectionDraft.title = next.title;
    connectionDraft.driver = next.driver;
    if (!connectionDraft.editing && !connectionDraft.target) connectionDraft.initialPick = true;
  } else {
    if (connectionDraft && !next.id) return false;
    connectionDraft = next;
  }
  if (next.id) tab = 'connect';
  return !!next.id;
}
function freePort() {
  const used = new Set(data.state.routes.map((r) => r.port));
  let p = 17801;
  while (used.has(p)) p++;
  return p;
}
function routeById(id) {
  return data.state.routes.find((r) => r.id === id);
}
function choicesFor(target) {
  return data.state.routes.filter((r) => r.targets.includes(target));
}
function linkNotice(message, failed = false) {
  const d = connectionDraft;
  d.feedback = message;
  d.failed = failed;
  if ($('link-result')) {
    $('link-result').className = failed ? 'result failed' : 'result ok';
    $('link-result').textContent = message;
  }
}
function suggested(d) {
  if (!d.title || !d.driver) return null;
  return (data.state.shortcuts || []).find(
    (h) =>
      h.name === d.title.trim() &&
      h.driver === d.driver.trim().toLowerCase() &&
      routeById(h.routeId)?.targets.includes(h.target),
  );
}
function targetLabel(address, routeId, selected = false) {
  const labels = (data.state.shortcuts || []).filter(
    (h) => h.target === address && (!routeId || h.routeId === routeId),
  );
  if (!labels.length) return address;
  if (selected && connectionDraft.title) {
    // A shared host can be reached through several unrelated proxies. Never
    // display a different saved connection as the current right-click target.
    const mine = suggested(connectionDraft);
    return mine && labels.includes(mine) ? mine.name + ' · ' + address : address;
  }
  const label =
    labels.length > 2
      ? t(labels.length + ' 个连接', labels.length + ' connections')
      : labels.map((h) => h.name).join(' / ');
  return label + ' · ' + address;
}
function drawConnection(main) {
  const d = connectionDraft;
  const remembered = suggested(d);
  if (d.initialPick && data.version) {
    d.initialPick = false;
    if (remembered) {
      d.target = remembered.target;
      d.preset = true;
      d.routeId = remembered.routeId;
    }
  }
  const targets = [...new Set(data.state.routes.flatMap((r) => r.targets))].sort();
  const known = targets.length > 0;
  const existing = d.preset && targets.includes(d.target);
  const dialect =
    {
      mysql: 'MySQL',
      postgres: 'PostgreSQL',
      postgresql: 'PostgreSQL',
      sqlserver: 'SQL Server',
      redis: 'Redis',
    }[d.driver.toLowerCase()] || d.driver;
  const title = d.title ? esc(d.title) + ' · ' + esc(dialect) : t('配置连接代理', 'Connect via proxy');
  main.innerHTML = `<section id="link" aria-label="${t('配置代理', 'Configure proxy')}">
    <div class="line"><h2>${title}</h2>${btn('link-reset', t('清空草稿', 'Clear draft'), '', 'quiet')}</div>
    <p class="muted">${d.title ? t('选择或填写当前连接的主机和端口。这里的选择不会自动修改 DBX。', 'Choose the current host and port. DBX settings stay unchanged.') : t('为新建或已有连接准备代理。登录信息由 DBX 管理。', 'Prepare a proxy for a new or saved connection. DBX handles login.')}</p>
    <div class="link-line">
      <label for="link-target">${t('数据库地址', 'Database address')}</label>
      <div class="link-value">
       ${known ? '<select id="link-target">' + option('', t('手动填写主机和端口', 'Enter host and port'), existing ? d.target : '') + targets.map((s) => option(s, targetLabel(s), existing ? d.target : '')).join('') + '</select>' : ''}
       ${existing ? '' : '<input id="' + (known ? 'link-manual' : 'link-target') + '" aria-label="' + t('目标主机和端口', 'Target host and port') + '" value="' + esc(d.target) + '" type="text" placeholder="db.example.test:3306" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="270">'}
      </div>
    </div>
    <div id="link-options"></div><div id="link-result" role="status"></div>
  </section>`;
  drawLinkOptions();
  linkNotice(d.feedback, d.failed);
}
function drawLinkOptions() {
  const d = connectionDraft,
    { nodes, routes } = data.state;
  const matches = choicesFor(d.target);
  const current = routeById(d.routeId);
  const chosen = current || (!d.routeId && matches.length === 1 ? matches[0] : null);
  const canUse = !!chosen?.targets.includes(d.target);
  const targetOption = $('link-target')?.selectedOptions?.[0];
  if (d.preset && targetOption?.value === d.target) {
    targetOption.textContent = targetLabel(d.target, chosen?.id, true);
  }
  const otherSource = (route, address) => address !== d.target || route.id !== chosen?.id;
  const chain = d.editing ? d.chain : chosen?.chain || [];
  const available = !offline && data.engine;
  const nodeName = (id) => {
    const n = nodes.find((x) => x.id === id);
    return n ? n.name + ' · ' + kinds[n.kind] : t('节点已移除', 'Removed node');
  };
  const desc = (r) =>
    r.name +
    ' · ' +
    (r.targets.includes(d.target)
      ? t('已允许', 'Allowed')
      : t(r.targets.length + ' 个目标', r.targets.length + ' targets'));
  function line(l, v) {
    return (
      '<div class="link-line"><div class="link-label">' +
      l +
      '</div><div class="link-value">' +
      v +
      '</div></div>'
    );
  }
  function drawEditor() {
    const hops = d.chain
      .map(
        (id, i) =>
          '<div class="hoprow"><span>' +
          (i + 1) +
          '</span><select data-step="' +
          i +
          '" aria-label="' +
          t('第 ' + (i + 1) + ' 跳', 'Hop ' + (i + 1)) +
          '">' +
          (!nodes.some((n) => n.id === id) ? option('', t('重新选择代理', 'Choose a replacement'), '') : '') +
          nodes.map((n) => option(n.id, nodeName(n.id), id)).join('') +
          '</select>' +
          (i ? btn('link-up', '↑', String(i)) : '') +
          (i < d.chain.length - 1 ? btn('link-down', '↓', String(i)) : '') +
          btn('link-delete', t('移除', 'Remove'), String(i), 'quiet') +
          '</div>',
      )
      .join('');
    const buttons =
      d.chain.length === 6
        ? ''
        : (nodes.some((n) => !d.chain.includes(n.id))
            ? btn('link-add', t('＋ 添加已有代理', '＋ Add existing proxy'))
            : '') +
          btn('link-node', t('＋ 新建代理', '＋ New proxy')) +
          btn('link-import', t('导入链接', 'Import links'), '', 'quiet');
    return (
      line(
        t('线路名称', 'Route name'),
        '<input id="link-name" maxlength="48" autocomplete="off" aria-label="' +
          t('线路名称', 'Route name') +
          '" value="' +
          esc(d.name) +
          '" placeholder="' +
          t('例如，开发网关', 'For example, Dev gateway') +
          '">',
      ) +
      line(
        t('代理顺序', 'Hop order'),
        hops +
          '<div class="actions">' +
          buttons +
          '</div><small>' +
          t('代理按从 DBX 到目标数据库的顺序排列。', 'List proxies in order from DBX to the database.') +
          '</small>',
      ) +
      line(
        t('适用范围', 'Scope'),
        '<span>' +
          t('仅允许', 'Only allow') +
          ' <code>' +
          esc(d.target || t('当前填写的地址', 'the address entered above')) +
          '</code> · ' +
          t('不改动已有线路', 'Existing routes are unchanged') +
          '</span><details><summary>' +
          t('高级设置', 'Advanced') +
          '</summary>' +
          field(
            'localPort',
            t('本地 SOCKS5 端口', 'Local SOCKS5 port'),
            d.port || freePort(),
            'number',
            'min="1024" max="65535" id="link-port"',
          ) +
          '</details>',
      ) +
      '<div class="line link-bottom">' +
      btn('link-back', t('取消编辑', 'Cancel'), '', 'quiet') +
      btn(
        'link-save',
        available ? t('保存并启用线路', 'Save and enable') : t('保存为停用线路', 'Save disabled'),
        '',
        'primary',
      ) +
      '</div>'
    );
  }
  const sorted = [...matches, ...routes.filter((r) => !matches.includes(r))];
  const picker =
    !d.editing && d.byTarget && routes.length
      ? line(
          t('沿用其他连接', 'Reuse a route'),
          '<div class="link-pick"><select id="link-source" aria-label="' +
            t('选取来源目标', 'Choose source target') +
            '">' +
            option('', t('按已记住的连接名或地址选择', 'Choose a remembered name or address'), '') +
            routes
              .flatMap((r) =>
                r.targets
                  .filter((x) => otherSource(r, x))
                  .map((x) => option(r.id, targetLabel(x, r.id) + ' · ' + r.name, '')),
              )
              .join('') +
            '</select>' +
            btn('link-browse', t('按线路名选择', 'Browse by route'), '', 'quiet') +
            '</div><small>' +
            t(
              '保留当前目标。若线路未允许该目标，将复制到新草稿。',
              'The destination stays the same. If it is not allowed, the hops open in a new draft.',
            ) +
            '</small>',
        )
      : line(
          t('代理线路', 'Proxy route'),
          '<div class="link-pick">' +
            (routes.length
              ? '<select id="link-route" aria-label="' +
                t('代理线路', 'Proxy route') +
                '">' +
                option('', t('选择已有线路', 'Choose a saved route'), chosen?.id || '') +
                sorted.map((r) => option(r.id, desc(r), chosen?.id)).join('') +
                '</select>'
              : '') +
            btn('link-new', t('＋ 新建线路', '＋ New route'), '', routes.length ? '' : 'primary') +
            '</div>' +
            (routes.some((r) => r.targets.some((x) => otherSource(r, x)))
              ? '<div>' +
                btn(
                  'link-browse',
                  t('沿用其他连接或地址的线路', 'Reuse a route by name or address'),
                  '',
                  'text-link',
                ) +
                '</div>'
              : ''),
        );
  const path = chain.length
    ? line(
        t('连接路径', 'Connection path'),
        '<div class="link-path">' +
          ['DBX', ...chain.map(nodeName), d.target || t('目标数据库', 'Database')].map(esc).join(' → ') +
          '</div>',
      )
    : '';
  let content = '';
  if (d.editing) content = drawEditor();
  else if (d.byTarget && routes.length) content = '';
  else if (chosen) {
    const up = available && data.status[chosen.id] === 'listening';
    const enable = available && canUse && !chosen.enabled;
    const msg = !d.target
      ? t(
          '填写上方地址，检查该线路是否允许此目标。',
          'Enter the target to check whether this route allows it.',
        )
      : !canUse
        ? t(
            '这条线路尚未允许该目标。可复制代理顺序，单独创建一条线路。',
            'Target not allowed. Copy the hops to make a dedicated route.',
          )
        : enable
          ? t('当前线路已停用，启用后可以测试。', 'Enable this route to run a test.')
          : !up
            ? t(
                '线路尚未监听，请检查常驻服务并刷新状态。',
                'Listener unavailable. Check the companion and refresh.',
              )
            : t(
                '目标已允许。测试线路只检查网络，登录请使用 DBX 的「测试连接」。',
                'Target allowed. A probe checks the network. Verify login with Test Connection in DBX.',
              );
    const copy = btn('link-fork', t('复制并调整', 'Copy and adjust'), chosen.id, canUse ? '' : 'primary');
    content =
      path +
      line(
        t('可用性', 'Status'),
        '<span>' +
          msg +
          '</span><div class="actions">' +
          (canUse && up ? btn('link-test', t('测试线路', 'Test route'), chosen.id, 'primary') : '') +
          (enable ? btn('link-enable', t('启用线路', 'Enable route'), chosen.id, 'primary') : '') +
          copy +
          '</div>' +
          (chosen.targets.length > 1
            ? '<small>' +
              t(
                '原线路允许 ' + chosen.targets.length + ' 个目标。复制后只保留当前目标。',
                'This route allows ' + chosen.targets.length + ' targets. A copy keeps just this target.',
              ) +
              '</small>'
            : ''),
      );
    const remembered = suggested(d);
    if (d.title && d.driver && canUse) {
      const same = remembered?.target === d.target && remembered.routeId === chosen.id;
      const explanation = same
        ? t('与同名连接的记录相符，请核对地址。', 'Matches a remembered name. Verify the address.')
        : t(
            '仅记住名称、数据库类型和这里的选择，方便下次打开。',
            'Remember this name, driver, route and target for future visits.',
          );
      content += line(
        t('快捷选择', 'Shortcut'),
        '<div class="actions"><small>' +
          explanation +
          '</small>' +
          btn(
            same ? 'link-forget' : 'link-remember',
            same
              ? t('忘记选择', 'Forget')
              : remembered
                ? t('更新记忆', 'Update shortcut')
                : t('记住此选择', 'Remember'),
            chosen.id,
            'text-link',
          ) +
          '</div>',
      );
    }
    if (canUse && up) {
      content += line(
        t('在 DBX 中应用', 'Apply in DBX'),
        '<div class="actions"><code>SOCKS5 · 127.0.0.1:' +
          chosen.port +
          '</code>' +
          btn('copy', t('复制地址', 'Copy address'), chosen.id, 'text-link') +
          '</div><span>' +
          t(
            '在连接的「隧道/代理」→「代理」中选择对应档案。测试连接后保存并重连。',
            'Create or edit the connection. Under Tunnel/Proxy → Proxy, choose a profile for this endpoint.',
          ) +
          '</span><details><summary>' +
          t('没有对应的隧道档案？', 'No matching profile?') +
          '</summary><p class="muted">' +
          t(
            '选「自定义（仅此连接）」。类型选 SOCKS5，用户名和密码留空。',
            'Without a profile, choose Custom (this connection only), use SOCKS5 and leave credentials blank.',
          ) +
          '</p><small>' +
          t(
            '保留原有的 SSH 和 TLS 配置，确认代理在链中的顺序。',
            'Save and reconnect. Preserve other SSH and TLS settings.',
          ) +
          '</small></details>',
      );
    }
  } else if (!routes.length)
    content =
      '<p class="muted">' +
      t('还没有线路。点击「新建线路」即可添加第一个代理。', 'Use New route to add the first proxy.') +
      '</p>';
  else if (matches.length > 1)
    content =
      '<p class="muted">' +
      t('多条线路允许该地址，请手动选择。', 'Multiple routes allow this target. Choose one.') +
      '</p>';
  $('link-options').innerHTML = (d.editing ? '' : picker) + content;
}

function onConnectionInput(el) {
  if (el.tagName !== 'INPUT') return;
  const d = connectionDraft;
  linkNotice('');
  if (el.id === 'link-target' || el.id === 'link-manual') {
    d.target = el.value.trim();
    d.preset = false;
    drawLinkOptions();
  }
  if (el.id === 'link-name') d.name = el.value;
  if (el.id === 'link-port') d.port = el.value;
}
function onConnectionChange(el) {
  if (el.tagName !== 'SELECT') return;
  const d = connectionDraft;
  linkNotice('');
  if (el.id === 'link-target') {
    d.target = el.value;
    d.preset = !!el.value;
    d.routeId = '';
    render();
    if (!d.target) $('link-manual')?.focus();
    return;
  }
  if (el.id === 'link-source' && el.value) {
    const r = routeById(el.value);
    if (!r) return;
    d.byTarget = false;
    d.routeId = r.id;
    if (!r.targets.includes(d.target)) {
      void connectAction('link-fork', r.id);
      return;
    }
  }
  if (el.id === 'link-route') d.routeId = el.value;
  if (el.dataset.step !== undefined) d.chain[Number(el.dataset.step)] = el.value;
  drawLinkOptions();
}
async function connectAction(cmd, id) {
  const d = connectionDraft,
    { routes, nodes } = data.state;
  const i = Number(id),
    current = routeById(id);
  linkNotice('');
  const region = $('link');
  const lock = !!region && ['link-test', 'link-save', 'link-remember', 'link-forget'].includes(cmd);
  if (lock) region.inert = true;
  try {
    switch (cmd) {
      case 'link-remember':
      case 'link-forget': {
        if (!d.title || !d.driver || !current?.targets.includes(d.target))
          throw Error(t('先选择已允许的目标。', 'Choose an allowed target.'));
        const shortcut = {
          name: d.title.trim(),
          driver: d.driver.trim().toLowerCase(),
          routeId: current.id,
          target: d.target,
        };
        const forget = cmd === 'link-forget';
        const v = await invoke(forget ? 'forget' : 'shortcut', { shortcut });
        normalize(v);
        if (connectionDraft === d)
          d.feedback = forget
            ? t('已清除快捷选择，原线路保持不变。', 'Forgot the shortcut. The route remains unchanged.')
            : t('已记住，下次右键打开时会预选。', 'Remembered. The menu will suggest this next time.');
        break;
      }
      case 'link-enable':
        if (!current || current.enabled || !current.targets.includes(d.target) || !data.engine || offline)
          throw Error(t('线路状态已变化，请刷新。', 'Route changed. Refresh and retry.'));
        show(
          t('启用线路', 'Enable route'),
          '<p>' +
            esc(current.name) +
            ' · SOCKS5 · 127.0.0.1:' +
            current.port +
            '</p><p>' +
            t('启用后将允许以下目标，请核对范围。', 'Check all destinations that will be enabled.') +
            '</p><ul>' +
            current.targets.map((s) => '<li>' + esc(s) + '</li>').join('') +
            '</ul>',
          () => mutate('route', { route: { ...current, enabled: true } }),
          t('确认启用', 'Enable'),
        );
        return;
      case 'link-browse':
        d.byTarget = !d.byTarget;
        break;
      case 'link-reset':
        connectionDraft = startDraft({
          id: d.id,
          name: d.title,
          dbType: d.driver,
        });
        connectionDraft.initialPick = false;
        break;
      case 'link-new':
      case 'link-fork':
        if (cmd === 'link-fork' && !current)
          throw Error(t('线路已变更，请刷新。', 'Route changed. Refresh and retry.'));
        d.byTarget = false;
        d.editing = true;
        d.chain = cmd === 'link-fork' ? [...current.chain] : [];
        d.name = cmd === 'link-fork' ? current.name.slice(0, 34) + t(' 副本', ' copy') : '';
        if (d.name) {
          const base = d.name;
          let n = 2;
          while (routes.some((r) => r.name === d.name)) d.name = base + ' ' + n++;
        }
        d.port = '';
        break;
      case 'link-back':
        d.editing = false;
        d.chain = [];
        d.name = '';
        d.port = '';
        break;
      case 'link-import':
        if (d.chain.length >= 6) return;
        importForm((added) => {
          if (d !== connectionDraft || !d.editing) return;
          if (added.length === 1) d.chain.push(added[0].id);
          else if (added.length)
            d.feedback = t(
              '已导入多个代理，点击「添加已有代理」按需选择。',
              'Multiple proxies imported. Use Add existing proxy to choose a hop.',
            );
        });
        return;
      case 'link-node':
        if (d.chain.length >= 6) return;
        nodeForm({}, (n) => {
          if (d === connectionDraft && d.editing && n) d.chain.push(n.id);
        });
        return;
      case 'link-add': {
        const n = nodes.find((n) => !d.chain.includes(n.id));
        if (n && d.chain.length < 6) d.chain.push(n.id);
        break;
      }
      case 'link-up':
      case 'link-down': {
        const j = i + (cmd === 'link-up' ? -1 : 1);
        if (i >= 0 && i < d.chain.length && j >= 0 && j < d.chain.length)
          [d.chain[i], d.chain[j]] = [d.chain[j], d.chain[i]];
        break;
      }
      case 'link-delete':
        d.chain.splice(i, 1);
        break;
      case 'link-save': {
        if (
          !d.target ||
          !/^(\[[a-f0-9:.]+\]|[a-z0-9_.-]+):[1-9]\d{0,4}$/i.test(d.target) ||
          Number(d.target.split(':').at(-1)) > 65535
        )
          throw Error(
            t(
              '请填写完整的数据库主机和端口，如 db.example.test:3306。',
              'Enter host:port, for example db.example.test:3306.',
            ),
          );
        const name = d.name.trim(),
          port = Number(d.port || freePort());
        if (!name || routes.some((r) => r.name === name))
          throw Error(t('请填写未使用的线路名称。', 'Choose a unique name.'));
        if (!d.chain.length) throw Error(t('请先添加一个代理。', 'Add a proxy first.'));
        if (new Set(d.chain).size !== d.chain.length || d.chain.some((id) => !nodes.some((n) => n.id === id)))
          throw Error(t('请检查重复或已移除的代理。', 'Remove duplicate or missing hops.'));
        const route = {
          id: '',
          name,
          port,
          chain: [...d.chain],
          targets: [d.target],
          enabled: !!data.engine && !offline,
        };
        const v = await invoke('route', { route });
        normalize(v);
        if (connectionDraft !== d) {
          render();
          return;
        }
        d.editing = false;
        d.routeId = data.state.routes.find((r) => r.port === port)?.id || '';
        d.preset = true;
        d.feedback = t(
          '专用线路已保存。仍需在 DBX 中选择代理。',
          'Dedicated route saved. Select the proxy in DBX.',
        );
        break;
      }
      case 'link-test': {
        if (!current?.targets.includes(d.target))
          throw Error(t('目标已变更，请重新选择。', 'Select an allowed target.'));
        const target = d.target;
        linkNotice(t('测试中…', 'Testing…'));
        const v = await invoke('test', { id, target });
        if (
          d !== connectionDraft ||
          target !== d.target ||
          d.editing ||
          tab !== 'connect' ||
          $('link-route')?.value !== id
        )
          return;
        linkNotice(
          (v.mysql
            ? t('已收到 MySQL 握手，尚未验证登录', 'MySQL greeting, login unverified')
            : t('SOCKS 请求已接受，尚未验证登录', 'SOCKS accepted, login unverified')) +
            ' · ' +
            v.ms +
            ' ms',
        );
        return;
      }
      default:
        return;
    }
    render();
    if (cmd === 'link-new' || cmd === 'link-fork') $('link-name')?.focus();
    if (cmd === 'link-browse') ($('link-source') || $('link-route'))?.focus();
  } catch (e) {
    if (connectionDraft === d) linkNotice(errorText(e), true);
  } finally {
    if (lock) region.inert = false;
  }
}
