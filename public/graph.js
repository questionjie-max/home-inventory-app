'use strict';
/*
 * 图谱页：原生 canvas 力导向布局，零第三方依赖。
 * 支持两种视图：物品关联（物品—物品）、存放位置（房间/柜子—物品 + 房间→柜子层级）。
 * 支持拖动节点、拖动画布平移、滚轮/双指/按钮缩放、点节点跳转。
 */
(function () {
  const COLORS = { item: '#0b5fe6', room: '#c2740a', sublocation: '#e8a317', tag: '#178a5b' };
  const LABEL_MAX = 9;

  function nodeRadius(n) {
    const base = n.kind === 'item' ? 5 : n.kind === 'room' ? 9 : n.kind === 'sublocation' ? 7 : 7;
    return base + Math.min(8, Math.sqrt(n.degree || 0) * 2.4);
  }

  function shortLabel(s) {
    s = String(s || '');
    return s.length > LABEL_MAX ? s.slice(0, LABEL_MAX) + '…' : s;
  }

  window.drawGraph = function (canvas, data, opts = {}) {
    const ctx = canvas.getContext('2d');
    const nodes = data.nodes.map((n) => ({ ...n, x: 0, y: 0, vx: 0, vy: 0, fixed: false, degree: 0 }));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges = data.edges.filter((e) => byId.has(e.source) && byId.has(e.target));
    for (const e of edges) { byId.get(e.source).degree++; byId.get(e.target).degree++; }
    const showAllItemLabels = opts.labelItems || (data.shown_items || nodes.length) <= 40;

    const W = () => canvas.clientWidth || 360;
    const H = () => canvas.clientHeight || 480;
    const cam = { x: 0, y: 0, k: 1 };

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(W() * dpr);
      canvas.height = Math.round(H() * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // 初始位置：圆形散开
    const n = nodes.length || 1;
    const R = Math.min(W(), H()) * 0.38;
    nodes.forEach((node, i) => {
      const a = (i / n) * Math.PI * 2;
      const r = R * (0.3 + 0.7 * (((i * 37) % 100) / 100));
      node.x = Math.cos(a) * r;
      node.y = Math.sin(a) * r * 1.1;
    });

    let alpha = 1;
    let raf = null;

    function tick() {
      const cx = 0, cy = 0;
      for (const node of nodes) {
        if (node.fixed) { node.vx = 0; node.vy = 0; continue; }
        // 向中心轻拉
        node.vx += (cx - node.x) * 0.0035;
        node.vy += (cy - node.y) * 0.0035;
      }
      // 节点间斥力（截断远处）
      const CUT = 220 * 220;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          if (dx > 220 || dx < -220 || dy > 220 || dy < -220) continue;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = (i % 2 ? 1 : -1) * 0.7; dy = 0.7; d2 = 1; }
          if (d2 > CUT) continue;
          const f = 1300 / d2;
          const dist = Math.sqrt(d2);
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          if (!a.fixed) { a.vx += fx; a.vy += fy; }
          if (!b.fixed) { b.vx -= fx; b.vy -= fy; }
        }
      }
      // 边的弹簧
      const LINK = 64;
      for (const e of edges) {
        const a = byId.get(e.source);
        const b = byId.get(e.target);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (dist - LINK) * 0.004;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        if (!a.fixed) { a.vx += fx; a.vy += fy; }
        if (!b.fixed) { b.vx -= fx; b.vy -= fy; }
      }
      for (const node of nodes) {
        if (node.fixed) continue;
        node.vx *= 0.86;
        node.vy *= 0.86;
        const sp = Math.hypot(node.vx, node.vy);
        if (sp > 18) { node.vx *= 18 / sp; node.vy *= 18 / sp; }
        node.x += node.vx;
        node.y += node.vy;
      }
      alpha *= 0.985;
    }

    function screenPos(node) {
      return {
        x: (node.x - cam.x) * cam.k + W() / 2,
        y: (node.y - cam.y) * cam.k + H() / 2,
      };
    }

    function edgeColor(e) {
      if (e.type === 'contains') return 'rgba(194,116,10,0.55)';
      if (e.type === 'stored') return 'rgba(194,116,10,0.28)';
      if (e.type === 'linked') return 'rgba(98,98,104,0.5)';
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      const kinds = [a.kind, b.kind];
      if (kinds.includes('tag')) return 'rgba(23,138,91,0.32)';
      if (kinds.includes('room') || kinds.includes('sublocation')) return 'rgba(194,116,10,0.32)';
      return 'rgba(98,98,104,0.45)';
    }

    function draw() {
      const w = W();
      const h = H();
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#f4f3ef';
      ctx.fillRect(0, 0, w, h);

      // 边
      ctx.lineWidth = 1;
      for (const e of edges) {
        const a = byId.get(e.source);
        const b = byId.get(e.target);
        const pa = screenPos(a);
        const pb = screenPos(b);
        ctx.beginPath();
        ctx.strokeStyle = edgeColor(e);
        // 房间→柜子的层级边用虚线，物品→空间的边用实线
        ctx.setLineDash(e.type === 'contains' ? [5, 4] : []);
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 节点
      for (const node of nodes) {
        const p = screenPos(node);
        const r = Math.max(2.5, nodeRadius(node) * cam.k);
        if (p.x < -30 || p.y < -30 || p.x > w + 30 || p.y > h + 30) continue;
        ctx.beginPath();
        ctx.fillStyle = COLORS[node.kind] || '#64748b';
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        if (node.status === 'taken_out') {
          ctx.beginPath();
          ctx.strokeStyle = '#b42318';
          ctx.lineWidth = 2;
          ctx.arc(p.x, p.y, r + 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // 标签（位置/标签常显；物品按数量与连接数显示）
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = '600 10px -apple-system, "SF Pro Text", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", sans-serif';
      for (const node of nodes) {
        const p = screenPos(node);
        const r = Math.max(2.5, nodeRadius(node) * cam.k);
        const isItem = node.kind === 'item';
        if (p.x < -20 || p.y < -20 || p.x > w + 20 || p.y > h + 20) continue;
        if (isItem && !showAllItemLabels && node.degree < 2) continue;
        if (isItem && cam.k < 0.7 && node.degree < 2) continue;
        const text = shortLabel(node.label);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(244,243,239,0.95)';
        ctx.strokeText(text, p.x, p.y + r + 3);
        ctx.fillStyle = isItem ? '#0a4dc2' : '#45454a';
        ctx.fillText(text, p.x, p.y + r + 3);
      }
    }

    function loop() {
      raf = null;
      if (alpha > 0.012) {
        tick();
        tick();
      }
      draw();
      if (alpha > 0.012 || dragging || pointers.size >= 1 && panLast) kick();
    }

    function kick(a = 0.35) {
      if (a > alpha) alpha = a;
      if (!raf) raf = requestAnimationFrame(loop);
    }

    // ---------- 交互 ----------
    const pointers = new Map();
    let dragging = null;
    let panLast = null;
    let downMoved = false;
    let downNode = null;
    let pinchStart = 0;
    let pinchK = 1;

    function localPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    function hitTest(pt) {
      let best = null;
      let bestD = Infinity;
      for (const node of nodes) {
        const p = screenPos(node);
        const r = nodeRadius(node) * cam.k + 9;
        const d = Math.hypot(p.x - pt.x, p.y - pt.y);
        if (d <= r && d < bestD) { best = node; bestD = d; }
      }
      return best;
    }

    function toWorld(pt) {
      return {
        x: (pt.x - W() / 2) / cam.k + cam.x,
        y: (pt.y - H() / 2) / cam.k + cam.y,
      };
    }

    function onDown(e) {
      canvas.setPointerCapture(e.pointerId);
      const pt = localPoint(e);
      pointers.set(e.pointerId, pt);
      downMoved = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchStart = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        pinchK = cam.k;
        if (dragging) { dragging.fixed = false; dragging = null; }
        panLast = null;
        return;
      }
      if (pointers.size > 2) return;
      const hit = hitTest(pt);
      downNode = hit || null;
      if (hit) {
        dragging = hit;
        hit.fixed = true;
      } else {
        panLast = { ...pt };
      }
    }

    function onMove(e) {
      const pt = localPoint(e);
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, pt);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        cam.k = Math.min(3.5, Math.max(0.35, pinchK * dist / pinchStart));
        draw();
        return;
      }
      if (dragging) {
        const wp = toWorld(pt);
        dragging.x = wp.x;
        dragging.y = wp.y;
        dragging.vx = 0;
        dragging.vy = 0;
        downMoved = true;
        kick(0.3);
        return;
      }
      if (panLast) {
        const dx = pt.x - panLast.x;
        const dy = pt.y - panLast.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) downMoved = true;
        cam.x -= dx / cam.k;
        cam.y -= dy / cam.k;
        panLast = { ...pt };
        draw();
      }
    }

    function onUp(e) {
      pointers.delete(e.pointerId);
      if (dragging) {
        const node = dragging;
        dragging = null;
        node.fixed = false;
        kick(0.25);
        if (!downMoved && node === downNode && opts.onNodeClick) opts.onNodeClick(node);
      }
      if (pointers.size === 0) { panLast = null; downNode = null; }
    }

    function onWheel(e) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0012);
      cam.k = Math.min(3.5, Math.max(0.35, cam.k * factor));
      draw();
    }

    function onResize() { resize(); draw(); }

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);

    resize();
    kick(1);

    return {
      zoomIn() { cam.k = Math.min(3.5, cam.k * 1.25); draw(); },
      zoomOut() { cam.k = Math.max(0.35, cam.k / 1.25); draw(); },
      reset() {
        cam.x = 0; cam.y = 0; cam.k = 1;
        for (const node of nodes) { node.vx = 0; node.vy = 0; }
        alpha = 0.8;
        kick(0.8);
      },
      screenOf(id) {
        const node = byId.get(id);
        return node ? screenPos(node) : null;
      },
      destroy() {
        if (raf) cancelAnimationFrame(raf);
        raf = null;
        canvas.removeEventListener('pointerdown', onDown);
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerup', onUp);
        canvas.removeEventListener('pointercancel', onUp);
        canvas.removeEventListener('wheel', onWheel);
        window.removeEventListener('resize', onResize);
      },
    };
  };
})();
