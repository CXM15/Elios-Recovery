import {
  displayAmount, findReceipt, isAddress, isSupported, prepareOperation,
  readAccount, readCashRecipient, simulateSignature, verifySigned,
} from "./chain.mjs";

const el = (id) => document.getElementById(id);
const address = el("account");
const operation = el("operation");
const recipient = el("recipient");
const statusRecipient = el("status-recipient");
const rabbyChainId = 999n;
let snapshot;
let cash;
let provider;
let connected;
let prepared;
let authenticated;
let pending;
let running = false;
let clockStart = 0;
address.value = "";
statusRecipient.value = "";
recipient.value = "";
el("amount").value = "";

const announced = new Set();
window.addEventListener("eip6963:announceProvider", ({ detail }) => {
  if (detail?.info?.rdns === "io.rabby" && typeof detail.provider?.request === "function") {
    announced.add(detail.provider);
  }
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

function status(id, message, error = false) {
  const target = el(id);
  if (target.textContent !== message) target.textContent = message;
  target.dataset.error = String(error);
}

function details(id, entries) {
  el(id).replaceChildren(...entries.map(([label, value, code = false]) => {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    if (code) {
      const element = document.createElement("code");
      element.textContent = value;
      description.append(element);
    } else {
      description.textContent = value;
    }
    row.append(term, description);
    return row;
  }));
}

function walletMatches() {
  return isSupported(snapshot) && connected === snapshot.kernel.value.owner;
}

function buttons() {
  const supported = isSupported(snapshot);
  el("refresh").disabled = running;
  el("simulate").disabled = running || !supported;
  el("check-cash").disabled = running || !supported;
  el("connect").disabled = running || !supported;
  el("prepare").disabled = running || Boolean(pending) || !supported || snapshot?.funds.status !== "fulfilled";
  el("sign").hidden = !prepared || Boolean(authenticated) || Boolean(pending);
  el("sign").disabled = running || !walletMatches();
  el("send").hidden = !authenticated;
  el("send").disabled = running || !walletMatches() || Boolean(pending);
  for (const id of ["account", "operation", "recipient", "status-recipient", "amount"]) el(id).disabled = running;
}

async function run(action) {
  if (running) return;
  running = true;
  buttons();
  try {
    await action();
  } finally {
    running = false;
    buttons();
  }
}

function clearDraft() {
  prepared = authenticated = undefined;
  details("operation-details", []);
  if (!pending) status("operation-status", "");
  buttons();
}

function timeLabel(seconds) {
  return new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false });
}

function duration(seconds) {
  const count = Math.max(0, Math.floor(seconds));
  const days = Math.floor(count / 86400);
  const hours = Math.floor(count / 3600) % 24;
  const minutes = Math.floor(count / 60) % 60;
  return (days ? days + "天 " : "") + hours + "小时 " + minutes + "分 " + count % 60 + "秒";
}

function windowLabel(request) {
  if (!request?.amount) return "链上暂无申请。";
  if (!request.opens || request.opens >= request.expires) return "申请时间暂无法核实。";
  const now = snapshot.timestamp + (performance.now() - clockStart) / 1000;
  if (now < request.opens) return "冷静期剩余 " + duration(request.opens - now);
  if (now < request.expires) return "执行窗口剩余 " + duration(request.expires - now);
  return "该申请已超过执行窗口。";
}

function windowRows(request, decimals = 6, unit = "USDC") {
  if (!request?.amount) return [];
  return [
    ["申请额度", displayAmount(request.amount, decimals) + " " + unit],
    ["链上申请时间", timeLabel(request.submitted)],
    ["最早执行", timeLabel(request.opens)],
    ["窗口截止", timeLabel(request.expires)],
  ];
}

function renderWindows() {
  const vault = snapshot?.vault?.value;
  if (vault) status("vault-status", windowLabel(vault));
  if (snapshot?.lim?.value) status("lim-status", windowLabel(snapshot.lim.value));
  if (cash) status("cash-status", windowLabel(cash));
}

function updateWalletText() {
  if (!connected) return;
  status("wallet-status", walletMatches()
    ? "已连接正确的 Owner · " + connected
    : "当前 Rabby 地址与这笔账户链上的 Owner 不符。", !walletMatches());
}

function clearSnapshot() {
  snapshot = undefined;
  cash = undefined;
  el("usdc").textContent = el("hUsdc").textContent = "—";
  el("explorer").hidden = true;
  el("explorer").removeAttribute("href");
  for (const id of ["checks", "simulation-checks", "vault-details", "lim-details", "cash-details"]) details(id, []);
  status("simulation-status", "读取账户后可运行 ERC‑4337 检查。");
  status("vault-status", "等待读取账户。");
  status("lim-status", "等待读取 limUSD 状态。");
  status("cash-status", "每个收款地址有独立的提款申请。");
  clearDraft();
}

function showSnapshot(result) {
  snapshot = result;
  clockStart = performance.now();
  const { funds, kernel, vault, lim, ownerGas, nonce } = snapshot;
  if (funds.value) {
    el("usdc").textContent = displayAmount(funds.value.usdc);
    el("hUsdc").textContent = displayAmount(funds.value.hUsdc);
  }
  const link = el("explorer");
  link.href = "https://hyperevmscan.io/address/" + snapshot.account;
  link.hidden = false;

  if (kernel.value) {
    const { owner, rootId, validator, hook, entryPoint } = kernel.value;
    const rows = [
      ["Owner", owner || "未取得", Boolean(owner)],
      ["根验证器 ID", rootId, true],
      ["验证器", validator, true],
      ["提款 Hook", hook, true],
      ["EntryPoint", entryPoint, true],
    ];
    if (nonce?.value) rows.push(["Nonce 序号", nonce.value.sequence.toString()], ["Nonce Key", nonce.value.key, true]);
    if (ownerGas?.value) rows.push(["Owner HYPE", displayAmount(BigInt(ownerGas.value), 18)]);
    details("checks", rows);
  }
  if (kernel.reason) status("simulation-status", kernel.reason.message, true);
  if (vault?.value) {
    details("vault-details", [
      ["金库已配置", vault.value.configured ? "是" : "否"],
      ["金库权限已启用", vault.value.enabled ? "是" : "否"],
      ["赎回规则", vault.value.allowsDelayedWithdraw ? "3 · 需延时额度" : "未识别"],
      ...windowRows(vault.value),
    ]);
  } else if (vault?.reason) {
    status("vault-status", "金库状态读取失败 · " + vault.reason.message, true);
  }
  if (lim?.value) {
    details("lim-details", [
      ["可用份额", displayAmount(lim.value.shares, 18) + " limUSD"],
      ["Liminal 待兑付", displayAmount(lim.value.pending, 18) + " limUSD"],
      ["延时赎回权限", lim.value.configured && lim.value.enabled && lim.value.allowsDelayedWithdraw ? "已核实" : "未确认"],
      ["即时赎回费率", displayAmount(lim.value.feeBps, 2) + "%"],
      ["Liminal 赎回", lim.value.paused ? "已暂停" : "开放"],
      ...windowRows(lim.value, 18, "limUSD"),
    ]);
  } else if (lim?.reason) {
    status("lim-status", "limUSD 状态读取失败 · " + lim.reason.message, true);
  }
  if (snapshot.cash?.value && statusRecipient.value.toLowerCase() === kernel.value?.owner) showCash(snapshot.cash.value);
  status("account-status", "HyperEVM 区块 " + BigInt(snapshot.block).toLocaleString("zh-CN")
    + (funds.value ? " · 数据已更新" : " · 余额读取失败"), !funds.value);
  if (!supported()) status("wallet-status", "未核实该账户的 Elios 恢复配置。", true);
  else if (!connected) status("wallet-status", "可以连接 Rabby。查询及只读模拟无需连接钱包。");
  updateWalletText();
  renderWindows();
}

function supported() {
  return isSupported(snapshot);
}

function showCash(value) {
  cash = value;
  details("cash-details", [["USDC 提款保护", cash.protected ? "已启用" : "未启用"], ...windowRows(cash)]);
  renderWindows();
}

async function refresh(event) {
  event?.preventDefault();
  await run(async () => {
    const account = address.value.trim().toLowerCase();
    clearSnapshot();
    if (!isAddress(account)) {
      status("account-status", "请输入有效的 Elios 智能账户地址。", true);
      return;
    }
    status("account-status", "正在读取 HyperEVM…");
    try {
      showSnapshot(await readAccount(account));
    } catch (error) {
      status("account-status", error.message, true);
    }
  });
}

function currentRabby() {
  const ethereum = window.ethereum;
  return [...announced][0] || window.rabby?.ethereum
    || ethereum?.providers?.find((item) => item.isRabby)
    || (ethereum?.isRabby ? ethereum : undefined);
}

const invalidateWallet = () => {
  connected = undefined;
  clearDraft();
  status("wallet-status", "Rabby 地址或网络已改变，请重新连接。");
};

async function confirmWallet() {
  const [accounts, chainId] = await Promise.all([
    provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" }),
  ]);
  if (BigInt(chainId) !== rabbyChainId || accounts?.[0]?.toLowerCase() !== snapshot.kernel.value.owner) {
    invalidateWallet();
    throw new Error("请在 Rabby 使用链上 Owner，网络选择 HyperEVM。");
  }
  return accounts[0].toLowerCase();
}

function toggleDestination() {
  const vault = !operation.value.startsWith("cash-");
  el("amount-label").textContent = operation.value.startsWith("lim-") ? "份额（limUSD）" : "金额（USDC）";
  el("recipient-label").hidden = recipient.hidden = vault;
  recipient.required = !vault;
  el("vault-destination").hidden = !vault;
}

el("account-form").addEventListener("submit", refresh);
address.addEventListener("input", () => {
  connected = undefined;
  statusRecipient.value = "";
  recipient.value = "";
  el("amount").value = "";
  status("wallet-status", "读取账户后可连接 Rabby。");
  if (!pending) {
    el("transaction").hidden = true;
    el("transaction").removeAttribute("href");
  }
  clearSnapshot();
  status("account-status", "点击读取链上数据。");
});

el("simulate").addEventListener("click", () => run(async () => {
  details("simulation-checks", []);
  status("simulation-status", "正在模拟全零签名…");
  try {
    const result = await simulateSignature(snapshot);
    details("simulation-checks", [
      ["Nonce 序号", result.sequence.toString()],
      ["完整 Nonce", "0x" + result.nonce.toString(16).padStart(64, "0"), true],
      ["UserOperation 哈希", result.hash, true],
      ["RPC 模拟结果", result.rejection, true],
    ]);
    status("simulation-status", result.signatureRejected
      ? "EntryPoint 返回 AA24，全零签名按预期被拒绝。"
      : "未获得预期的 AA24，请查看实际回退原因。", !result.signatureRejected);
  } catch (error) {
    status("simulation-status", error.message, true);
  }
}));

statusRecipient.addEventListener("input", () => {
  cash = undefined;
  details("cash-details", []);
  status("cash-status", "点击查询此地址的链上提款申请。");
});

el("status-form").addEventListener("submit", (event) => {
  event.preventDefault();
  return run(async () => {
    const destination = statusRecipient.value.trim().toLowerCase();
    const priorAccount = snapshot.account;
    cash = undefined;
    details("cash-details", []);
    status("cash-status", "正在查询申请…");
    try {
      showSnapshot(await readAccount(priorAccount));
      showCash(await readCashRecipient(snapshot, destination));
    } catch (error) {
      status("cash-status", error.message, true);
    }
  });
});

el("connect").addEventListener("click", () => run(async () => {
  try {
    const detected = currentRabby();
    if (!detected) throw new Error("未发现 Rabby。请在 Rabby 手机端的 DApp 浏览器打开本站。");
    if (provider !== detected) {
      provider?.removeListener?.("accountsChanged", invalidateWallet);
      provider?.removeListener?.("chainChanged", invalidateWallet);
      provider = detected;
      provider.on?.("accountsChanged", invalidateWallet);
      provider.on?.("chainChanged", invalidateWallet);
    }
    await provider.request({ method: "eth_requestAccounts" });
    const chain = await provider.request({ method: "eth_chainId" });
    if (BigInt(chain) !== rabbyChainId) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x3e7" }] });
    }
    connected = await confirmWallet();
    updateWalletText();
  } catch (error) {
    status("wallet-status", error.message, true);
  }
}));

el("operation-form").addEventListener("input", () => {
  toggleDestination();
  clearDraft();
});

el("operation-form").addEventListener("submit", (event) => {
  event.preventDefault();
  return run(async () => {
    clearDraft();
    status("operation-status", "正在读取链上权限和账户状态…");
    try {
      prepared = await prepareOperation(snapshot.account, operation.value, recipient.value.trim().toLowerCase(), el("amount").value.trim());
      const names = {
        "vault-request": "申请金库赎回额度",
        "vault-withdraw": "赎回到 Elios 智能账户",
        "lim-quota": "申请 limUSD 赎回额度",
        "lim-queue": "提交 limUSD 标准赎回，等待 Liminal 兑付",
        "lim-instant": "即时赎回 limUSD 到 Elios 智能账户",
        "cash-request": "申请向外部地址转出",
        "cash-withdraw": "向外部地址转出",
      };
      const isLim = prepared.mode.startsWith("lim-");
      const quote = prepared.expectedAssets;
      details("operation-details", [
        ["操作", names[prepared.mode]],
        ["金额", displayAmount(prepared.amount, isLim ? 18 : 6) + (isLim ? " limUSD" : " USDC")],
        ...(quote === undefined ? [] : [["模拟净到账", displayAmount(quote) + " USDC · 实际成交受链上价格影响"]]),
        ["资金目的地址", prepared.destination, true],
        ["目标合约", prepared.target, true],
        ["UserOperation 哈希", prepared.hash, true],
        ["无效签名检查", prepared.rejection, true],
      ]);
      status("operation-status", "目标调用已通过只读检查。连接正确的 Rabby Owner 后，可签名并验证实际执行结果。");
    } catch (error) {
      status("operation-status", error.message, true);
    }
  });
});

el("sign").addEventListener("click", () => run(async () => {
  const intent = prepared;
  try {
    const owner = await confirmWallet();
    status("operation-status", "请在 Rabby 核对要签名的 UserOperation 哈希。");
    const signature = await provider.request({ method: "personal_sign", params: [intent.hash, owner] });
    if (prepared !== intent) throw new Error("签名期间账户或操作已改变，请重新模拟。");
    await confirmWallet();
    status("operation-status", "正在验证 Owner 签名及模拟执行后的链上结果…");
    const verified = await verifySigned(intent, signature);
    if (prepared !== intent) throw new Error("验证期间操作已改变，请重新模拟。");
    authenticated = { signature, ...verified };
    status("operation-status", "签名和执行结果已通过只读验证。预计 Gas 约 " + displayAmount(verified.cost, 18)
      + " HYPE，实际费用以 Rabby 确认页为准。");
  } catch (error) {
    authenticated = undefined;
    status("operation-status", error.message, true);
  }
}));

el("send").addEventListener("click", () => run(async () => {
  const intent = prepared;
  const signed = authenticated;
  if (!intent || !signed || pending) return;
  try {
    await confirmWallet();
    const verified = await verifySigned(intent, signed.signature);
    if (intent !== prepared || signed !== authenticated) throw new Error("操作已改变，请重新模拟。");
    await confirmWallet();
    status("operation-status", "请在 Rabby 确认 EntryPoint 交易与 HYPE Gas。");
    const hash = await provider.request({ method: "eth_sendTransaction", params: [verified.tx] });
    if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error("钱包未返回有效的交易哈希。请先查看 Rabby 的活动记录。");
    pending = { hash, opHash: intent.hash, account: intent.snapshot.account, mode: intent.mode };
    prepared = authenticated = undefined;
    const link = el("transaction");
    link.href = "https://hyperevmscan.io/tx/" + hash;
    link.hidden = false;
    status("operation-status", "交易已提交，正在等待 UserOperation 链上执行结果。");
    void pollReceipt(pending);
  } catch (error) {
    status("operation-status", error.message, true);
  }
}));

async function pollReceipt(attempt) {
  for (let tries = 0; tries < 24 && pending === attempt; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 3500));
    try {
      const success = await findReceipt(attempt.hash, attempt.opHash, attempt.account);
      if (success === null) continue;
      pending = undefined;
      if (address.value.toLowerCase() === attempt.account && !running) {
        try { await run(async () => showSnapshot(await readAccount(attempt.account))); } catch {}
      }
      status("operation-status", success
        ? (attempt.mode === "lim-queue" ? "标准赎回已提交。等待 Liminal 将 USDC 兑付到智能账户。" : "已核对 EntryPoint 的 UserOperation 成功事件。")
        : "交易未产生匹配的 UserOperation 成功事件，请查看交易详情。", !success);
      buttons();
      return;
    } catch {
      // The explorer link stays available during transient RPC failures.
    }
  }
  if (pending === attempt) status("operation-status", "暂未核实链上结果。请从交易链接或 Rabby 活动记录确认，避免重复提交。", true);
}

toggleDestination();
setInterval(renderWindows, 1000);
buttons();
