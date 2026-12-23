# TABLE/ON Swagger v0.5.2

GitHub Pages가 main /docs를 배포하는 기존 저장소에 ZIP의 docs 폴더를 병합하세요. 기존 docs/index.html 등 게임 파일은 덮어쓰지 않습니다. 신규 파일은 docs/docs/index.html, docs/docs/openapi.yaml 두 개입니다.

배포 URL: https://soyeon911.github.io/boardgame/docs/
OpenAPI: https://soyeon911.github.io/boardgame/docs/openapi.yaml

기존 swagger.html, openapi.yaml, openapi-v052.yaml을 docs/ 바로 아래에 이미 추가했다면 해당 Swagger 파일만 삭제해도 됩니다. 게임 파일은 삭제하지 마세요. SQL 또는 Edge Function 변경은 필요 없습니다. 실제 API 테스트는 운영 서버 상태를 변경하므로 테스트 방을 사용하세요. Swagger UI는 외부 CDN 접근이 필요합니다.
