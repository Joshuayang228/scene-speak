// 旧设置保存的是完整 API 前缀，包含无版本号的自建代理。仅移除中台额外追加的 v1，
// 原有版本号和路由保持不变，超时、认证和请求体仍由 media 管理。
export function mediaFetch(baseUrl: string): typeof fetch {
  const base = baseUrl.replace(/\/+$/, '')
  if (/\/v\d+$/i.test(base)) return fetch
  return (url, init) => {
    const prefix = base + '/v1/'
    if (typeof url !== 'string' || !url.startsWith(prefix)) throw new Error('语音服务地址不匹配')
    return fetch(base + '/' + url.slice(prefix.length), init)
  }
}
