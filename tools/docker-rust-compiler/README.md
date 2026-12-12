# Comandos simplificados:

  ## Construir la imagen una sola vez
  docker build -t rust-builder .

  ## Para sqlite-engine:
  docker run --rm -v "$(pwd):/app" rust-builder sqlite-engine

  ## Para schema-engine:
  docker run --rm -v "$(pwd):/app" rust-builder schema-engine

  ## Para query-engine:
  docker run --rm -v "$(pwd):/app" rust-builder query-engine