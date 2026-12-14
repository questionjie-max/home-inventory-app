# node:24-alpine 官方多架构镜像（amd64 / arm64 均可，绿联 DH4300 Plus 是 arm64）
FROM node:24-alpine

WORKDIR /app

# 零第三方依赖，不需要 npm install
COPY package.json server.js ./
COPY public ./public

ENV NODE_ENV=production \
    PORT=18765 \
    DATA_DIR=/data \
    RUN_AS=node

# 数据卷：SQLite + 照片都在 /data，备份即拷这个目录
VOLUME ["/data"]
EXPOSE 18765

# 以 root 启动仅为把挂载的 /data 属主交给 node 用户，
# server.js 启动后立即降权为 node 用户运行（见 server.js 顶部）。
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:18765/api/me || exit 1

CMD ["node", "server.js"]
