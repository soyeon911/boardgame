# TABLE/ON Swagger v0.6.0

이번 통합 배포의 docs/docs/index.html 및 docs/docs/openapi.yaml을 기존 저장소에 병합하세요. 게임 파일과 서버도 함께 v0.6.0으로 업그레이드해야 합니다.

Swagger: https://soyeon911.github.io/boardgame/docs/
OpenAPI: https://soyeon911.github.io/boardgame/docs/openapi.yaml

게임 API의 detach 명령은 접속만 해제합니다. close는 방과 종속 데이터를 영구 삭제합니다. API 테스트에는 전용 테스트 방을 사용하세요. 이전 버전 Swagger 파일이 있다면 해당 Swagger 파일만 제거할 수 있습니다. 외부 CDN 접근이 필요합니다.
