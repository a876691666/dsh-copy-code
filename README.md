# dsh-copy-code

DSH Web GUI 里点代码即复制：行内代码复制整段，多行代码块只复制你点的那一行。

## 安装（其他机器）

```bash
# 装进默认 desktop profile
dsh plugin --profile desktop add github:a876691666/dsh-copy-code#v1.0.0
# 或 web profile
dsh plugin --profile web add github:a876691666/dsh-copy-code#v1.0.0
```

装完**重启 DSH**（Host 侧插件代码在启动时加载）；纯客户端插件刷新页面即可。

> 用 tag 固定版本；想跟最新源码就去掉 `#v1.0.0`。

## 行为

- 点击行内代码 `like this` → 复制整段文本。
- 点击多行代码块的某一行 → **只复制该行**，不会跨行。
- 悬停多行代码块会高亮当前行；复制后出现简短确认提示。
- 以下点击会被忽略：结束文本选择的点击、带修饰键（⌘/Ctrl/Shift/Alt）的点击、代码区域之外的点击、空白行。

## 结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半：空实现，仅为让 bundle 行有合法入口 |
| `client.js` | Client 半：document 级 click 监听 + 悬浮高亮 + 复制提示 |
| `cordis.patch.yml` | bundle patch，挂一行 |
| `locale/*.json` | 中英文案 |

## 开发验证

```bash
node scripts/verify-client.mjs   # 用假 DOM + React stub 跑客户端逻辑
```
