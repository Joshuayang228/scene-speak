import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApiRouter } from './routes/api.js'
import { DEFAULT_DATA_DIR, resolveSafeDataPath } from './storage/json-store.js'

const PORT = Number(process.env.PORT || 3001)

export function createApp(dataDir: string = DEFAULT_DATA_DIR): express.Express {
  const app = express()
  app.use(cors())
  app.use(express.json({ limit: '2mb' }))

  // 本地确定性音频缓存静态目录
  const audioDir = resolveSafeDataPath(dataDir, 'audio')
  fs.mkdirSync(audioDir, { recursive: true })
  app.use('/audio', express.static(audioDir))

  // 业务 REST API
  app.use('/api', createApiRouter(dataDir))

  // 生产构建静态资源托管（npm run build 后单端口直接运行）
  const distDir = path.resolve(process.cwd(), 'dist')
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir))
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  return app
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) {
  const app = createApp()
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[英语学习] 本地服务已启动：http://localhost:${PORT}`)
  })
}
