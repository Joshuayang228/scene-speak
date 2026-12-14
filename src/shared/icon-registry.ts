/**
 * 语义图标注册表（对齐 ../my-agent/src/shared/icon-registry.ts）
 * 背景：业务组件直接散乱导入不同风格的 Lucide 图标会导致视觉几何与尺寸阶梯漂移。
 * 设计意图：把“图标语义”与“具体 Lucide 组件”集中收敛，统一采用纤细几何体系与 12/14/16/20 尺寸阶梯。
 */

import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Compass,
  EyeOff,
  FileText,
  Headphones,
  Home,
  ListTree,
  LoaderCircle,
  MapPin,
  Menu,
  Mic,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'

export const APP_ICONS = {
  // 视图与导航
  home: Home,
  scenarioTree: ListTree,
  intentView: Compass,
  referenceMap: MapPin,
  menu: Menu,
  settings: Settings,
  theme: Palette,

  // 动作与控制
  add: Plus,
  compose: SquarePen,
  edit: Pencil,
  search: Search,
  importCorpus: FileText,
  refresh: RefreshCw,
  close: X,
  delete: Trash2,
  more: MoreHorizontal,
  promote: ArrowUpRight,
  refactor: SlidersHorizontal,
  recommend: Sparkles,
  crossScenario: Shuffle,

  // 状态与展开
  mastered: CheckCircle2,
  learning: Circle,
  check: Check,
  loading: LoaderCircle,
  chevronDown: ChevronDown,
  chevronUp: ChevronUp,
  chevronRight: ChevronRight,

  // 听说音频
  playAudio: Volume2,
  playlist: Headphones,
  blindMode: EyeOff,
  mic: Mic,
  stop: Square,
} as const
