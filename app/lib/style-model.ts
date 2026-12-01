/**
 * An explainable prototype based on hand-labelled reference images.
 * These coordinates describe selected images; they are not an AI assessment
 * of a person's body, identity, personality, or objective aesthetic quality.
 */
export type AxisKey = "decoration" | "contrast" | "structure" | "ease";
export type StyleVector = Record<AxisKey, number>;
export type SignalType = "inspire" | "wear";
export type PreferenceSignal = { lookId: string; type: SignalType };

export type Look = {
  id: string;
  name: string;
  subtitle: string;
  tags: string[];
  palette: string[];
  vector: StyleVector;
  imageIndex: number;
};

export const AXES: { key: AxisKey; label: string; left: string; right: string }[] = [
  { key: "decoration", label: "视觉表达", left: "简洁", right: "装饰" },
  { key: "contrast", label: "配色对比", left: "柔和", right: "鲜明" },
  { key: "structure", label: "线条轮廓", left: "柔软", right: "利落" },
  { key: "ease", label: "穿着廓形", left: "合体", right: "宽松" },
];

/** Image indexes correspond to the 4-column, 2-row lookbook contact sheet. */
export const LOOKS: Look[] = [
  {
    id: "quiet-tailoring",
    name: "克制的线条",
    subtitle: "黑白之间，把轮廓留给自己。",
    tags: ["极简", "剪裁", "通勤"],
    palette: ["#282927", "#F2F0E9", "#A8AAA4"],
    vector: { decoration: 12, contrast: 75, structure: 90, ease: 38 },
    imageIndex: 0,
  },
  {
    id: "natural-softness",
    name: "自然的呼吸感",
    subtitle: "奶油色、针织与亚麻的松弛日常。",
    tags: ["自然", "低饱和", "松弛"],
    palette: ["#E4DAC9", "#B6AA8C", "#F3EEE4"],
    vector: { decoration: 18, contrast: 18, structure: 22, ease: 88 },
    imageIndex: 1,
  },
  {
    id: "everyday-city",
    name: "城市的日常",
    subtitle: "条纹衬衫与牛仔，熟悉也有分寸。",
    tags: ["都市", "条纹", "日常"],
    palette: ["#263B52", "#D7E0E4", "#56718B"],
    vector: { decoration: 30, contrast: 58, structure: 66, ease: 62 },
    imageIndex: 2,
  },
  {
    id: "outdoor-utility",
    name: "走向户外",
    subtitle: "橄榄绿与实用层次，随时出发。",
    tags: ["机能", "户外", "叠穿"],
    palette: ["#69705A", "#394336", "#B3AD93"],
    vector: { decoration: 58, contrast: 30, structure: 74, ease: 83 },
    imageIndex: 3,
  },
  {
    id: "soft-romance",
    name: "柔和的浪漫",
    subtitle: "浅粉与奶白，让面料自然流动。",
    tags: ["柔和", "流动感", "浪漫"],
    palette: ["#D6B8B4", "#F1E7DD", "#BCA79C"],
    vector: { decoration: 74, contrast: 16, structure: 12, ease: 50 },
    imageIndex: 4,
  },
  {
    id: "experimental-shape",
    name: "轮廓的实验",
    subtitle: "炭灰、不对称，与一点不寻常。",
    tags: ["先锋", "不对称", "结构感"],
    palette: ["#353533", "#777570", "#C4C0B8"],
    vector: { decoration: 78, contrast: 48, structure: 94, ease: 80 },
    imageIndex: 5,
  },
  {
    id: "colour-energy",
    name: "鲜明的存在感",
    subtitle: "红与钴蓝，让颜色先开口。",
    tags: ["撞色", "街头", "活力"],
    palette: ["#BB3E34", "#3453B1", "#E7E1D3"],
    vector: { decoration: 65, contrast: 96, structure: 54, ease: 84 },
    imageIndex: 6,
  },
  {
    id: "warm-vintage",
    name: "旧时光的层次",
    subtitle: "棕色、格纹与温暖的复古叠穿。",
    tags: ["复古", "大地色", "层次"],
    palette: ["#71523E", "#A4825E", "#D3BE9E"],
    vector: { decoration: 68, contrast: 40, structure: 63, ease: 66 },
    imageIndex: 7,
  },
];

export type PreferenceSummary = {
  vector: StyleVector | null;
  count: number;
  closestLook: Look | null;
  reasons: string[];
};

export type StyleProfile = {
  inspire: PreferenceSummary;
  wear: PreferenceSummary;
  /** Number of unique look/type choices, up to 16. */
  count: number;
  /** Distinct selected reference images / all reference images, as a percentage.
   * This measures reference coverage, never confidence or model accuracy. */
  coverage: number;
  coverageLabel: string;
};

const lookById = new Map(LOOKS.map((look) => [look.id, look]));

export function getLookById(id: string): Look | undefined {
  return lookById.get(id);
}

/** Invalid persisted records are ignored, and duplicate choices count once. */
export function sanitizeSignals(input: unknown): PreferenceSignal[] {
  if (!Array.isArray(input)) return [];
  const unique = new Map<string, PreferenceSignal>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const { lookId, type } = entry as Record<string, unknown>;
    if (
      typeof lookId !== "string" ||
      !lookById.has(lookId) ||
      (type !== "inspire" && type !== "wear")
    ) continue;
    unique.set(`${type}:${lookId}`, { lookId, type });
  }
  return [...unique.values()];
}

/** Only finite numeric coordinates are accepted; numeric values are clamped. */
export function clampVector(input: unknown): StyleVector {
  const source = input && typeof input === "object"
    ? input as Partial<Record<AxisKey, unknown>>
    : {};
  return Object.fromEntries(AXES.map(({ key }) => {
    const value = source[key];
    return [key, typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : 50];
  })) as StyleVector;
}

/** Persisted manual coordinates must be complete and already valid.
 * Unlike clampVector, this validator never fills gaps with a neutral value. */
export function isStyleVector(input: unknown): input is StyleVector {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const source = input as Partial<Record<AxisKey, unknown>>;
  return AXES.every(({ key }) => {
    const value = source[key];
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
  });
}

/** Manual coordinates are only meaningful after at least one wear choice. */
export function restoreStyleState(input: unknown): {
  signals: PreferenceSignal[];
  overrides: StyleVector | null;
} {
  const source = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const signals = sanitizeSignals(source.signals);
  const overrides = signals.some((signal) => signal.type === "wear") && isStyleVector(source.overrides)
    ? clampVector(source.overrides)
    : null;
  return { signals, overrides };
}

/** No observations deliberately produces null rather than a fabricated centre. */
export function averageVectors(vectors: readonly StyleVector[]): StyleVector | null {
  if (vectors.length === 0) return null;
  const clean = vectors.map(clampVector);
  return Object.fromEntries(AXES.map(({ key }) => [
    key,
    Math.round(clean.reduce((total, vector) => total + vector[key], 0) / clean.length),
  ])) as StyleVector;
}

/** Equal-weight Euclidean distance to the hand-labelled reference anchors. */
export function closestLook(vector: StyleVector | null): Look | null {
  if (!vector) return null;
  const point = clampVector(vector);
  let nearest: Look | null = null;
  let nearestDistance = Infinity;
  for (const look of LOOKS) {
    const distance = AXES.reduce((sum, { key }) => sum + (point[key] - look.vector[key]) ** 2, 0);
    if (distance < nearestDistance) {
      nearest = look;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function describeVector(vector: StyleVector | null): string[] {
  if (!vector) return [];
  return [...AXES]
    .sort((a, b) => Math.abs(vector[b.key] - 50) - Math.abs(vector[a.key] - 50))
    .slice(0, 2)
    .map((axis) => {
      const value = vector[axis.key];
      if (Math.abs(value - 50) < 8) return `${axis.label}：在${axis.left}与${axis.right}之间较均衡`;
      return `${axis.label}：当前坐标更偏向${value < 50 ? axis.left : axis.right}`;
    });
}

function summarize(signals: PreferenceSignal[], type: SignalType): PreferenceSummary {
  const selected = signals.filter((signal) => signal.type === type);
  const vector = averageVectors(selected.map((signal) => lookById.get(signal.lookId)!.vector));
  return { vector, count: selected.length, closestLook: closestLook(vector), reasons: describeVector(vector) };
}

export function deriveProfile(input: readonly PreferenceSignal[] | unknown): StyleProfile {
  const signals = sanitizeSignals(input);
  const observedLooks = new Set(signals.map((signal) => signal.lookId)).size;
  const coverage = Math.round(observedLooks / LOOKS.length * 100);
  const coverageLabel = observedLooks === 0
    ? "尚未选择参考图"
    : observedLooks < 3
      ? "初步线索 · 可以继续探索"
      : observedLooks < 6
        ? "已有多组参考 · 继续用穿着验证"
        : "参考图覆盖较广 · 仍可随时调整";
  return {
    inspire: summarize(signals, "inspire"),
    wear: summarize(signals, "wear"),
    count: signals.length,
    coverage,
    coverageLabel,
  };
}
