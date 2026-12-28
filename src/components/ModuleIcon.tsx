import React from 'react'
import {
  LineChart,
  TrendingUp,
  Activity,
  Coins,
  Boxes,
  DollarSign,
  CircleDollarSign,
  Zap,
  ArrowDownToLine,
  ArrowRightLeft,
  CreditCard,
  MessageSquare,
  Compass,
  Crown,
  Gift,
  Bug,
  Wallet,
  Layers,
  Sparkles,
  Wrench,
  ShieldCheck,
  FileText,
  HelpCircle,
  Terminal,
  Lock,
  KeyRound,
  UserPlus,
  Users,
  Video,
  Share2,
  LucideIcon
} from 'lucide-react'

// 为每个已知模块映射精确的高精度 Lucide 图标
const MODULE_ICON_MAP: Record<string, LucideIcon> = {
  // 金融行情
  'financial-usStocks': LineChart,
  'financial-market': TrendingUp,
  'financial-indices': Activity,
  'financial-preciousMetals': Coins,
  'financial-commodities': Boxes,
  'financial-forex': DollarSign,
  'financial-crypto': CircleDollarSign,

  // 资产交易
  'asset-trxBuy': Zap,
  'asset-token': Coins,
  'asset-topUp': ArrowDownToLine,
  'asset-transfer': ArrowRightLeft,
  'asset-tokenTransfer': ArrowRightLeft,
  'asset-uCard': CreditCard,
  'asset-bankCard': CreditCard,
  'module-ucard': CreditCard,

  // 核心业务
  'module-vip': Crown,
  'module-vip-v2': Crown,
  'module-vip-modifyTag': Sparkles,
  'module-securityAudit': ShieldCheck,
  'module-reserveFund': FileText,
  'business-chat': MessageSquare,
  'business-discovery': Compass,
  'business-safeCenter': ShieldCheck,
  'business-serviceCenter': HelpCircle,
  'business-whitePaper': FileText,

  // 分享落地页
  'share-user': UserPlus,
  'share-group': Users,
  'share-meeting': Video,
  'share-moment': Share2,

  // 活动与邀请
  'activity-agentCenter': Sparkles,
  'activity-vipNumber': Crown,
  'activity-redPacket': Gift,
  'activity-invite': Sparkles,
  'activity-lottery': Gift,

  // 支持与申诉
  'dev-testPage': Bug,
  'dev-bridgeDebug': Wrench,
  'dev-vConsole': Terminal,
  'support-feedback': MessageSquare,
  'support-tradepwd-appeal': Lock,
  'support-tradepwd-appeal-v2': Lock,
  'support-iForget': KeyRound,
  'support-iForget-v2': KeyRound
}

// 分类兜底图标
const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
  financial: TrendingUp,
  asset: Wallet,
  business: Layers,
  share: Share2,
  activity: Sparkles,
  dev: Wrench
}

interface ModuleIconProps {
  moduleId?: string
  category?: string
  className?: string
}

export function ModuleIcon({ moduleId, category, className = 'w-4 h-4' }: ModuleIconProps) {
  let IconComponent: LucideIcon | undefined

  if (moduleId && MODULE_ICON_MAP[moduleId]) {
    IconComponent = MODULE_ICON_MAP[moduleId]
  } else if (category && CATEGORY_ICON_MAP[category]) {
    IconComponent = CATEGORY_ICON_MAP[category]
  } else {
    IconComponent = Layers
  }

  return <IconComponent className={className} />
}
