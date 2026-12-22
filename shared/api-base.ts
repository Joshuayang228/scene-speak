// 仅为已知官方根地址补版本，用户指定的网关路径和现有版本段保持原样。
export function officialApiBase(url: string) {
  const base = url.trim().replace(/\/+$/, '')
  if (/^https:\/\/api\.(openai|anthropic|deepseek)\.com$/i.test(base)) return base + '/v1'
  if (/^https:\/\/generativelanguage\.googleapis\.com$/i.test(base)) return base + '/v1beta'
  return base
}
