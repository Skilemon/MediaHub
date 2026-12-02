/**
 * 视频时间码的解析与格式化。
 *
 * 模型输出的 `timeline[].time` 并不总是 prompt 要求的 `mm:ss`：常见的有
 * `1:5`、`01:05`、`65`（秒）、`1分30秒`、甚至把模板里的 `"mm:ss"` 原样吐回来。
 * 这里统一解析成秒再重新格式化，解析不出的交给调用方丢弃，避免把不确定的
 * 字符串直接塞进「关键时间点」让用户点不到位置。
 */

const COLON_PATTERN = /^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/;
const CN_PATTERN =
  /^(?:(\d+)\s*(?:小时|时|h))?\s*(?:(\d+)\s*(?:分钟|分|m|min))?\s*(?:(\d+)\s*(?:秒|s|sec))?$/i;
const PLAIN_SECONDS = /^\d+(?:\.\d+)?$/;

/** 解析时间码，返回秒数；无法识别时返回 null。 */
export function parseTimecode(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;

  const text = raw.trim();
  if (!text) return null;

  const colon = text.match(COLON_PATTERN);
  if (colon) {
    const [, first, second, third] = colon;
    return third === undefined
      ? Number(first) * 60 + Number(second)
      : Number(first) * 3600 + Number(second) * 60 + Number(third);
  }

  if (PLAIN_SECONDS.test(text)) return Number(text);

  // 中文写法：1分30秒 / 2小时05分 / 第2分钟这类带序数词的一概判为不可解析。
  const cn = text.match(CN_PATTERN);
  if (cn) {
    const [, hours, minutes, seconds] = cn;
    if (hours === undefined && minutes === undefined && seconds === undefined) return null;
    return Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  }

  return null;
}

/** 格式化为 `m:ss`，超过 1 小时用 `h:mm:ss`。 */
export function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${secs}`;
  return `${minutes}:${secs}`;
}
