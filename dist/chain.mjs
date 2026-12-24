const usdc = "0xb88339cb7199b77e23db6e890353e22632ba630f";
const hUsdc = "0x744e4f26ee30213989216e1632d9be3547c4885b";
const pool = "0x00a89d7a5a02160f20150ebea7a2b5e4879a1a8b";
const limUsd = "0x1822bd335489d84abdd0779a7dcaeda0625e83c8";
const limPipe = "0x2e8c1256356e261150120a384d95dc0d0d00ae29";
export const entryPoint07 = "0x0000000071727de22e5e9d8baf0edac6f37da032";
const eliosValidator = "0xf9cc84639fb78f2948db39d74e74b9296f89cd0a";
const eliosHook = "0x0942df47dc6de55e2e2e84a3e90fdd5e8f1ad47e";
const rpcUrls = ["https://rpc.hyperliquid.xyz/evm", "https://rpc.hypurrscan.io", "https://rpc.hyperlend.finance"];
const selectors = {
  entryPoint: "0xa65d69d4",
  rootValidator: "0xf1f7f0f9",
  validationConfig: "0xb8afe17d",
  owner: "0x666e1b39",
  balanceOf: "0x70a08231",
  getNonce: "0x35567e1a",
  getUserOpHash: "0x22cdde4c",
  handleOps: "0x765e827f",
  execute: "0xe9ae5c53",
  executeUserOp: "0x8dd7712f",
  configuredPool: "0xa7c65c7e",
  poolEnabled: "0x46e9164c",
  poolRules: "0xa47bc791",
  poolQuota: "0x95bd2b21",
  requestQuota: "0x788fe2b1",
  protection: "0x9be11b45",
  requestStatus: "0x9a0ca8f8",
  announce: "0xec74b59b",
  withdraw: "0x69328dec",
  transfer: "0xa9059cbb",
  limQueue: "0xbe40b515",
  limInstant: "0xba087652",
  limPending: "0x53dc1dd3",
  limAllowance: "0xdd62ed3e",
  limPaused: "0x5c975abb",
  limFee: "0x80c5b9a8",

};
const zeroAddress = "0x" + "0".repeat(40);

function strip(hex) {
  return hex.slice(2).toLowerCase();
}

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function addressWord(address) {
  return strip(address).padStart(64, "0");
}

function readAddress(data, offset = 0) {
  const field = strip(data).slice(offset, offset + 64);
  if (!/^0{24}[0-9a-f]{40}$/.test(field)) throw new Error("RPC 返回了无效的地址字段。");
  return "0x" + field.slice(24);
}

export function isAddress(value) {
  return /^0x[0-9a-fA-F]{40}$/.test(value) && value.toLowerCase() !== zeroAddress;
}

function hex32(data) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(data)) throw new Error("RPC 返回了无效的 32 字节数据。");
  return data.toLowerCase();
}

let requestId = 0;
async function rpc(url, method, params = []) {
  const id = ++requestId;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(8500),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("RPC 请求失败（HTTP " + response.status + "）。");
  const data = await response.json();
  if (data.id !== id) throw new Error("RPC 返回了无法匹配的响应。");
  if (data.error) {
    const error = new Error(data.error.message || "RPC 执行失败。");
    error.rpcData = data.error.data;
    throw error;
  }
  if (!("result" in data)) throw new Error("RPC 响应缺少结果。");
  return data.result;
}

function transient(error) {
  return ["TimeoutError", "TypeError"].includes(error.name)
    || /rate limit|invalid block height|header not found|HTTP (403|429|5[0-9]{2})/i.test(error.message);
}

async function openChain() {
  const urls = [...rpcUrls];
  const verified = new Map();
  function check(url) {
    if (!verified.has(url)) verified.set(url, rpc(url, "eth_chainId").then((value) => BigInt(value) === 999n).catch(() => false));
    return verified.get(url);
  }
  async function request(method, params) {
    let error;
    for (const url of urls) {
      if (!(await check(url))) continue;
      try {
        return await rpc(url, method, params);
      } catch (failure) {
        if (!transient(failure)) throw failure;
        error = failure;
      }
    }
    throw error || new Error("无法连接 HyperEVM 主网 RPC。可切换网络后重试。");
  }
  return request;
}

async function readFunds(call, account) {
  const balanceData = selectors.balanceOf + addressWord(account);
  const [cash, deposit] = await Promise.all([call(usdc, balanceData), call(hUsdc, balanceData)]);
  return { usdc: BigInt(hex32(cash)), hUsdc: BigInt(hex32(deposit)) };
}

async function readKernel(call, account) {
  const [entry, root] = await Promise.all([
    call(account, selectors.entryPoint),
    call(account, selectors.rootValidator),
  ]);
  const entryPoint = readAddress(entry);
  const rootId = hex32(root).slice(0, 44);
  const validator = "0x" + rootId.slice(4);
  if (!rootId.startsWith("0x01") || !isAddress(validator)) {
    throw new Error("该账户的根验证器类型与 V6 支持的 Elios 账户不符。");
  }
  const config = await call(account, selectors.validationConfig + strip(rootId).padEnd(64, "0"));
  const hook = readAddress(config, 64);
  const owner = await call(validator, selectors.owner + addressWord(account))
    .then(readAddress).catch(() => null);
  return { entryPoint, rootId, validator, hook, owner };
}

export async function readAccount(account) {
  if (!isAddress(account)) throw new Error("请输入有效的智能账户地址。");
  const request = await openChain();
  const latest = await request("eth_getBlockByNumber", ["latest", false]);
  if (!latest?.number || !latest.timestamp) throw new Error("RPC 未返回最新区块。");
  let checkpoint = latest;
  let code;
  try {
    code = await request("eth_getCode", [account, checkpoint.number]);
  } catch (error) {
    if (!/invalid block height|header not found/i.test(error.message)) throw error;
    const lagged = "0x" + (BigInt(latest.number) - 12n).toString(16);
    checkpoint = await request("eth_getBlockByNumber", [lagged, false]);
    if (!checkpoint?.number || !checkpoint.timestamp) throw error;
    code = await request("eth_getCode", [account, checkpoint.number]);
  }
  const block = checkpoint.number;
  const call = (to, data) => request("eth_call", [{ to, data }, block]);
  if (!/^0x[0-9a-fA-F]+$/.test(code)) throw new Error("该地址在 HyperEVM 上没有合约。请核对 Elios 智能账户地址。");
  const [funds, kernel] = await Promise.allSettled([readFunds(call, account), readKernel(call, account)]);
  const snapshot = { account, block, timestamp: Number(BigInt(checkpoint.timestamp)), funds, kernel };
  if (isSupported(snapshot)) {
    const [vault, cash, ownerGas, nonce, lim] = await Promise.allSettled([
      readDelayedQuota(call, snapshot, pool, [selectors.withdraw]), readCash(call, snapshot, kernel.value.owner),
      request("eth_getBalance", [kernel.value.owner, block]), readNonce(request, snapshot, block), readLim(call, snapshot),
    ]);
    Object.assign(snapshot, { vault, cash, ownerGas, nonce, lim });
  }
  return snapshot;
}

function dynamicBytes(data) {
  return word(data.length / 2) + data.padEnd(Math.ceil(data.length / 64) * 64, "0");
}

export function isSupported(snapshot) {
  const kernel = snapshot?.kernel.value;
  return kernel?.entryPoint === entryPoint07 && kernel.validator === eliosValidator
    && kernel.hook === eliosHook && isAddress(kernel.owner);
}

function readWords(data, count) {
  const hex = strip(data);
  if (!/^[a-f0-9]+$/.test(hex) || hex.length !== count * 64) throw new Error("合约返回的数据长度不符合预期。");
  return Array.from({ length: count }, (_, i) => BigInt("0x" + hex.slice(i * 64, (i + 1) * 64)));
}

function timestamp(value) {
  if (value >= 253402300800n) throw new Error("合约返回了无效的时间戳。");
  return Number(value);
}

async function readDelayedQuota(call, snapshot, target, requiredSelectors) {
  const args = addressWord(snapshot.account) + addressWord(target);
  const [configured, enabled, encodedRules, encodedQuota] = await Promise.all(
    [selectors.configuredPool, selectors.poolEnabled, selectors.poolRules, selectors.poolQuota]
      .map((selector) => call(eliosValidator, selector + args))
  );
  const rules = strip(encodedRules);
  if (rules.length < 128 || readWords("0x" + rules.slice(0, 64), 1)[0] !== 32n) {
    throw new Error("金库权限列表格式未识别。");
  }
  const [count] = readWords("0x" + rules.slice(64, 128), 1);
  if (count > 64n || rules.length !== 128 + Number(count) * 256) throw new Error("金库权限记录长度异常。");
  const entries = Array.from({ length: Number(count) }, (_, i) => rules.slice(128 + i * 256, 384 + i * 256));
  const allowsDelayedWithdraw = requiredSelectors.every((selector) =>
    entries.some((rule) => rule.startsWith(strip(selector) + "0".repeat(56))
      && BigInt("0x" + rule.slice(-64)) === 3n)
  );
  const [amount, requested] = readWords(encodedQuota, 2);
  const submitted = timestamp(requested);
  return {
    configured: readWords(configured, 1)[0] === 1n,
    enabled: readWords(enabled, 1)[0] === 1n,
    allowsDelayedWithdraw,
    amount,
    submitted,
    opens: submitted ? submitted + 86400 : 0,
    expires: submitted ? submitted + 3 * 86400 : 0,
  };
}

function pendingShares(data, account) {
  const [shares] = readWords(data, 2);
  if (readAddress(data, 64) !== account.toLowerCase() && shares !== 0n) {
    throw new Error("现有 limUSD 排队申请的收款地址与智能账户不一致。");
  }
  return shares;
}

async function readLim(call, snapshot) {
  const account = addressWord(snapshot.account);
  const [quota, shares, queued, allowance, pause, fee] = await Promise.all([
    readDelayedQuota(call, snapshot, limPipe, [selectors.limQueue, selectors.limInstant]),
    call(limUsd, selectors.balanceOf + account),
    call(limPipe, selectors.limPending + account),
    call(limUsd, selectors.limAllowance + account + addressWord(limPipe)),
    call(limPipe, selectors.limPaused),
    call(limPipe, selectors.limFee),
  ]);
  return {
    ...quota,
    shares: BigInt(hex32(shares)),
    pending: pendingShares(queued, snapshot.account),
    allowance: BigInt(hex32(allowance)),
    paused: readWords(pause, 1)[0] !== 0n,
    feeBps: readWords(fee, 1)[0],
  };
}

async function readCash(call, snapshot, recipient) {
  const args = addressWord(snapshot.account) + addressWord(usdc);
  const [protection, status] = await Promise.all([
    call(eliosHook, selectors.protection + args),
    call(eliosHook, selectors.requestStatus + args + addressWord(recipient)),
  ]);
  const [amount, submitted, opens, expires] = readWords(status, 4);
  return {
    protected: readWords(protection, 1)[0] === 1n,
    amount, submitted: timestamp(submitted), opens: timestamp(opens), expires: timestamp(expires),
  };
}

export async function readCashRecipient(snapshot, recipient) {
  if (!isSupported(snapshot) || !isAddress(recipient)) throw new Error("请填写有效的 HyperEVM 收款地址。");
  const request = await openChain();
  return readCash((to, data) => request("eth_call", [{ to, data }, snapshot.block]), snapshot, recipient);
}

async function readNonce(request, snapshot, block) {
  const validator = snapshot.kernel.value.validator;
  const key = "0x0000" + strip(validator) + "0000";
  const nonce = BigInt(hex32(await request("eth_call", [{
    to: entryPoint07, data: selectors.getNonce + addressWord(snapshot.account) + word(key),
  }, block])));
  if (nonce >> 64n !== BigInt(key)) throw new Error("EntryPoint 返回的 Nonce Key 与验证器不符。");
  return { key, nonce, sequence: nonce & ((1n << 64n) - 1n) };
}

function kernelCall(target, data) {
  const execution = strip(target) + word(0n) + strip(data);
  return selectors.executeUserOp + strip(selectors.execute) + word(0n) + word(64n) + dynamicBytes(execution);
}

function packOp(account, nonce, callData, signature) {
  const fields = ["", strip(callData), "", strip(signature)].map(dynamicBytes);
  const offsets = [];
  let cursor = 9 * 32;
  for (const field of fields) {
    offsets.push(word(cursor));
    cursor += field.length / 2;
  }
  const accountGasLimits = (400000n << 128n) | 450000n;
  // The Owner pays the outer transaction. No paymaster or UserOperation reimbursement.
  return addressWord(account) + word(nonce) + offsets[0] + offsets[1]
    + word(accountGasLimits) + word(80000n) + word(0n) + offsets[2] + offsets[3] + fields.join("");
}

function txData(packed, beneficiary) {
  return selectors.handleOps + word(64n) + addressWord(beneficiary) + word(1n) + word(32n) + packed;
}

const errors = {
  "0xdbbb044b": "OnlyExecuteUserOp()",
  "0x220266b6": "FailedOp(uint256,string)",
  "0x65c8fd4d": "FailedOpWithRevert(uint256,string,bytes)",
};

function revertBytes(body, slot) {
  const pointer = body.slice(slot * 64, (slot + 1) * 64);
  if (!/^[a-f0-9]{64}$/.test(pointer)) return "";
  const offset = Number(BigInt("0x" + pointer)) * 2;
  if (!Number.isSafeInteger(offset) || offset + 64 > body.length) return "";
  const size = Number(BigInt("0x" + body.slice(offset, offset + 64))) * 2;
  return size <= 8192 && offset + 64 + size <= body.length ? body.slice(offset + 64, offset + 64 + size) : "";
}

export function describeRevert(error) {
  const value = typeof error.rpcData === "string" ? error.rpcData : error.rpcData?.data;
  if (!/^0x([\da-f]{2})+$/i.test(value || "")) return error.message;
  const data = value.toLowerCase();
  const selector = data.slice(0, 10);
  const body = data.slice(10);
  if (selector === "0x220266b6" || selector === "0x65c8fd4d" || selector === "0x08c379a0") {
    const reason = revertBytes(body, selector === "0x08c379a0" ? 0 : 1);
    const utf = new TextDecoder().decode(Uint8Array.from(reason.match(/../g) || [], (byte) => parseInt(byte, 16)));
    if (selector === "0x65c8fd4d") {
      const inner = "0x" + revertBytes(body, 2);
      return (utf || errors[selector]) + " · 内部错误 " + (errors[inner.slice(0, 10)] || inner);
    }
    return utf || errors[selector] || data;
  }
  return errors[selector] || data;
}

const dummySignature = "0x" + "00".repeat(65);

async function unsignedSimulation(request, snapshot, callData, block) {
  const { key, nonce, sequence } = await readNonce(request, snapshot, block);
  const owner = snapshot.kernel.value.owner;
  const packed = packOp(snapshot.account, nonce, callData, dummySignature);
  const hash = hex32(await request("eth_call", [{ to: entryPoint07, data: selectors.getUserOpHash + word(32n) + packed }, block]));
  const tx = { from: owner, to: entryPoint07, data: txData(packed, owner), value: "0x0" };
  let rejection;
  try {
    await request("eth_call", [tx, block]);
    rejection = "无效签名未被明确拒绝";
  } catch (error) {
    rejection = describeRevert(error);
  }
  return { key, nonce, sequence, hash, rejection, signatureRejected: /^AA24(?: |$)/.test(rejection) };
}

export async function simulateSignature(snapshot) {
  if (!isSupported(snapshot)) throw new Error("该账户配置与已核实的 Elios 合约不符。");
  const request = await openChain();
  const data = kernelCall(eliosValidator, selectors.owner + addressWord(snapshot.account));
  return unsignedSimulation(request, snapshot, data, "latest");
}

export function displayAmount(raw, decimals = 6) {
  const digits = raw.toString().padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "");
}

function parseAmount(text, decimals = 6) {
  const [whole, fraction = "", extra] = text.split(".");
  if (!/^[0-9]{1,20}$/.test(whole) || !/^[0-9]*$/.test(fraction)
    || fraction.length > decimals || extra !== undefined || text.endsWith(".")) {
    throw new Error("请输入正数，最多 " + decimals + " 位小数。");
  }
  const amount = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0"));
  if (amount === 0n) throw new Error("金额必须大于零。");
  return amount;
}

function activeAmount(status, amount, now) {
  if (!status.amount || !status.opens || status.expires <= status.opens) throw new Error("链上没有有效申请。");
  if (now < status.opens) throw new Error("申请仍在冷静期。");
  if (now >= status.expires) throw new Error("申请已过执行窗口。");
  if (amount > status.amount) throw new Error("金额超过链上已申请的额度。");
}

export async function prepareOperation(address, mode, recipient, textAmount) {
  const snapshot = await readAccount(address);
  if (!isSupported(snapshot) || snapshot.funds.status !== "fulfilled") throw new Error("Elios 配置或余额未能核实。");
  const isLim = mode.startsWith("lim-");
  const amount = parseAmount(textAmount, isLim ? 18 : 6);
  const { usdc: cash, hUsdc: vault } = snapshot.funds.value;
  let target, data, destination, expectedAssets;
  if (mode === "vault-request" || mode === "vault-withdraw") {
    const permission = snapshot.vault?.value;
    if (!permission?.configured || !permission.enabled || !permission.allowsDelayedWithdraw) {
      throw new Error("链上未确认 HyperLend 延时赎回权限。");
    }
    if (amount > vault) throw new Error("金额超过当前 hUSDC 仓位。");
    destination = snapshot.account;
    if (mode === "vault-request") {
      target = eliosValidator;
      data = selectors.requestQuota + addressWord(pool) + word(amount);
    } else {
      activeAmount(permission, amount, snapshot.timestamp);
      target = pool;
      data = selectors.withdraw + addressWord(usdc) + word(amount) + addressWord(destination);
    }
  } else if (isLim) {
    const permission = snapshot.lim?.value;
    if (!permission?.configured || !permission.enabled || !permission.allowsDelayedWithdraw) {
      throw new Error("链上未确认 limUSD 延时赎回权限。");
    }
    if (permission.paused) throw new Error("Liminal 赎回合约已暂停。");
    if (amount > permission.shares) throw new Error("金额超过当前 limUSD 份额。");
    destination = snapshot.account;
    if (mode === "lim-quota") {
      target = eliosValidator;
      data = selectors.requestQuota + addressWord(limPipe) + word(amount);
    } else {
      activeAmount(permission, amount, snapshot.timestamp);
      if (amount > permission.allowance) throw new Error("智能账户给予 Liminal 赎回合约的 limUSD 授权不足。");
      target = limPipe;
      const account = addressWord(destination);
      if (mode === "lim-queue") {
        data = selectors.limQueue + word(amount) + account.repeat(3);
      } else if (mode === "lim-instant") {
        data = selectors.limInstant + word(amount) + account.repeat(2);
      } else {
        throw new Error("请选择已核实的 limUSD 操作。");
      }
    }
  } else if (mode === "cash-request" || mode === "cash-withdraw") {
    if (!isAddress(recipient) || recipient === snapshot.account) throw new Error("请输入外部 HyperEVM 钱包地址。");
    if (amount > cash) throw new Error("金额超过智能账户中的 USDC。可先赎回金库份额。");
    destination = recipient;
    const status = await readCashRecipient(snapshot, destination);
    if (!status.protected) throw new Error("USDC 提款保护状态与已核实的 Elios 流程不符。");
    if (mode === "cash-request") {
      target = eliosHook;
      data = selectors.announce + addressWord(usdc) + addressWord(destination) + word(amount);
    } else {
      activeAmount(status, amount, snapshot.timestamp);
      target = usdc;
      data = selectors.transfer + addressWord(destination) + word(amount);
    }
  } else {
    throw new Error("请选择操作。");
  }

  const request = await openChain();
  // This checks the called contract. The wrapped simulation also checks the Kernel/EntryPoint path.
  try {
    const result = await request("eth_call", [{ from: snapshot.account, to: target, data }, snapshot.block]);
    if (mode === "cash-withdraw" && BigInt(hex32(result)) !== 1n) throw new Error("USDC 合约未返回成功。");
    if (mode === "lim-instant") {
      expectedAssets = BigInt(hex32(result));
      if (!expectedAssets) throw new Error("即时赎回的模拟到账金额为零。");
    }
  } catch (error) {
    throw new Error("目标合约模拟失败 · " + describeRevert(error));
  }
  const callData = kernelCall(target, data);
  const op = await unsignedSimulation(request, snapshot, callData, snapshot.block);
  if (!op.signatureRejected) throw new Error("无效签名模拟结果异常 · " + op.rejection);
  return { snapshot, mode, amount, destination, target, data, callData, expectedAssets, ...op };
}

function expectedState(prepared) {
  const { snapshot, mode, destination } = prepared;
  const account = addressWord(snapshot.account);
  switch (mode) {
    case "vault-request":
      return { to: eliosValidator, data: selectors.poolQuota + account + addressWord(pool) };
    case "lim-quota":
      return { to: eliosValidator, data: selectors.poolQuota + account + addressWord(limPipe) };
    case "lim-queue":
      return { to: limPipe, data: selectors.limPending + account };
    case "cash-request":
      return { to: eliosHook, data: selectors.requestStatus + account + addressWord(usdc) + addressWord(destination) };
    case "lim-instant":
    case "vault-withdraw":
    case "cash-withdraw":
      return { to: usdc, data: selectors.balanceOf + addressWord(destination) };
    default:
      throw new Error("未识别的恢复操作。");
  }
}

async function assertSimulationEffect(request, tx, packed, prepared, block) {
  const { default: simulationRuntime } = await import("./simulation-runtime.mjs");
  const target = expectedState(prepared);
  const targetCall = dynamicBytes(strip(target.data));
  const data = "0x97b2dcb9" + word(96n) + addressWord(target.to) + word(96 + packed.length / 2) + packed + targetCall;
  const [before, simulated] = await Promise.all([
    request("eth_call", [target, block]),
    request("eth_call", [{ ...tx, data }, block, { [entryPoint07]: { code: simulationRuntime } }]),
  ]);
  const result = strip(simulated);
  if (result.length < 448 || !/^[0-9a-f]+$/.test(result) || BigInt("0x" + result.slice(0, 64)) !== 32n) {
    throw new Error("模拟器未返回可验证的执行结果。");
  }
  const tuple = result.slice(64);
  const validation = BigInt("0x" + tuple.slice(128, 192));
  const targetSucceeded = BigInt("0x" + tuple.slice(256, 320)) === 1n;
  if ((validation & ((1n << 160n) - 1n)) !== 0n || !targetSucceeded) {
    throw new Error("模拟未确认有效签名与执行结果。");
  }
  const after = "0x" + revertBytes(tuple, 5);
  const { amount, mode } = prepared;
  if (mode === "lim-queue") {
    const account = prepared.snapshot.account;
    if (pendingShares(after, account) - pendingShares(before, account) !== amount) {
      throw new Error("模拟未确认指定 limUSD 份额加入该账户的赎回队列。");
    }
    return;
  }
  if (mode.endsWith("request") || mode === "lim-quota") {
    const fields = mode === "cash-request" ? 4 : 2;
    const [oldAmount, oldTime] = readWords(before, fields);
    const [newAmount, newTime, opens, expires] = readWords(after, fields);
    if (newAmount !== amount || newTime <= 0n || (oldAmount === newAmount && oldTime === newTime)) {
      throw new Error("模拟未创建预期的提款申请。");
    }
    if (fields === 4 && (opens - newTime !== 7n * 86400n || expires - newTime !== 10n * 86400n)) {
      throw new Error("链上返回的 USDC 执行窗口与预期不符。");
    }
    return;
  }
  const [oldBalance] = readWords(before, 1);
  const [newBalance] = readWords(after, 1);
  if (mode === "lim-instant") {
    const assets = newBalance - oldBalance;
    if (assets < prepared.expectedAssets) throw new Error("模拟到账低于最初报价，请重新模拟并核对净到账。");
    return assets;
  }
  if (newBalance - oldBalance !== amount) throw new Error("模拟未确认目标地址会收到指定数量的 USDC。");
}

export async function verifySigned(prepared, signature) {
  if (!/^0x[0-9a-f]{130}$/i.test(signature)) throw new Error("Rabby 未返回标准 65 字节签名。");
  const snapshot = await readAccount(prepared.snapshot.account);
  if (!isSupported(snapshot) || snapshot.kernel.value.owner !== prepared.snapshot.kernel.value.owner
    || snapshot.nonce?.value?.nonce !== prepared.nonce) {
    throw new Error("Owner、合约配置或 Nonce 已变化，请重新模拟后签名。");
  }
  const request = await openChain();
  const { block } = snapshot;
  const owner = snapshot.kernel.value.owner;
  const packed = packOp(snapshot.account, prepared.nonce, prepared.callData, signature);
  const tx = { from: owner, to: entryPoint07, value: "0x0", data: txData(packed, owner) };
  try {
    await request("eth_call", [tx, block]);
    const assets = await assertSimulationEffect(request, tx, packed, prepared, block);
    const [estimate, gasPrice, balance] = await Promise.all([
      request("eth_estimateGas", [tx]), request("eth_gasPrice"), request("eth_getBalance", [owner, "latest"]),
    ]);
    const gas = BigInt(estimate);
    const cost = gas * BigInt(gasPrice);
    if (BigInt(balance) < cost) throw new Error("Rabby Owner 的 HYPE 余额不足以支付预计 Gas。");
    return { tx, gas, cost, assets };
  } catch (error) {
    throw new Error("签名后的只读验证未通过 · " + describeRevert(error));
  }
}

const userOperationEvent = "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f";

export async function findReceipt(txHash, opHash, account) {
  const request = await openChain();
  const receipt = await request("eth_getTransactionReceipt", [txHash]);
  if (!receipt) return null;
  if (BigInt(receipt.status) !== 1n) return false;
  const event = receipt.logs.find((log) => log.address.toLowerCase() === entryPoint07
    && log.topics[0]?.toLowerCase() === userOperationEvent
    && log.topics[1]?.toLowerCase() === opHash
    && log.topics[2]?.toLowerCase() === "0x" + addressWord(account));
  if (!event) return false;
  return readWords(event.data, 4)[1] === 1n;
}
