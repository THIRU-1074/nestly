# syntax=docker/dockerfile:1
# UI stage: build the React app to static files. Node exists only here, never at runtime.
FROM node:20-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# Cap the heap so the build fits small builders (Render free tier).
RUN NODE_OPTIONS=--max-old-space-size=768 npm run build

# Build stage: compile and collect runtime dependencies (tests run locally / in CI, not here).
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
# No fat jar: package the app classes, then copy runtime dependencies next to them.
RUN mvn -B -q package -DskipTests \
    && mvn -B -q dependency:copy-dependencies -DincludeScope=runtime -DoutputDirectory=/build/lib \
    && cp target/nestly-*.jar /build/lib/app.jar

FROM eclipse-temurin:21-jre
RUN groupadd --system --gid 10001 nestly \
    && useradd --system --uid 10001 --gid nestly --home-dir /app nestly \
    && mkdir -p /app /data && chown nestly:nestly /app /data
WORKDIR /app
COPY --from=build /build/lib /app/lib
COPY --from=web /web/dist /app/static
ENV PORT=8080 \
    JOLT_BIND_ADDRESS=0.0.0.0 \
    DB_URL=jdbc:sqlite:/data/nestly.db \
    STATIC_DIR=/app/static \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75"
USER nestly
VOLUME /data
EXPOSE 8080
# bash /dev/tcp instead of curl: the JRE base image does not promise curl.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
    CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${PORT} && printf 'GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]
ENTRYPOINT ["java", "-cp", "/app/lib/*", "dev.thiru.nestly.Main"]
