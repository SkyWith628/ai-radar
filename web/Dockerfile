# 빌드 컨텍스트 = 레포 루트(docker-compose.yml). 쇼츠 미리보기가 studio/src 의 Remotion 구성을 가져다 쓴다.
FROM node:24-alpine AS build
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY studio/src /app/studio/src
# studio/src 의 import('react', 'remotion')가 web 의 패키지 하나로 풀리게 한다(React 인스턴스 하나)
RUN ln -s /app/web/node_modules /app/studio/node_modules
RUN npm run build

FROM nginx:alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
