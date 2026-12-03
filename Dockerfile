# Small image: build the std-only binary, run it next to web/ with curl available.
FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:stable-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/target/release/tinyblr /usr/local/bin/tinyblr
COPY web ./web
ENV TINYBLR_PORT=8080
EXPOSE 8080
CMD ["tinyblr"]
