# Corner Shop in Go. Built in one image, run in an empty one.
FROM golang:1-alpine AS build
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /shop .

FROM scratch
COPY --from=build /shop /shop
# Inside a container the app listens on every interface; the published port decides who can reach it.
ENV HOST=0.0.0.0 PORT=4482
USER 65534:65534
EXPOSE 4482
ENTRYPOINT ["/shop"]
