# 지도 자료의 출처

`public/world/` 아래의 파일은 아래 자료를 `scripts/world/`로 가공해 만들었다. 저장소의 MIT 라이선스가 아니라 각 자료의 조건을 따른다.

## OpenStreetMap

- 쓰인 곳: `v0/bundles/*.bin`(지형 높이 제외), `v0/wide.bin`(땅 높이 제외), `v0/plan.json`, `v0/places.json`, `v0/subway.json`, `v0/search.json`
- 저작자: © OpenStreetMap contributors
- 라이선스: Open Database License(ODbL) 1.0. https://www.openstreetmap.org/copyright
- 받은 곳과 날짜: 이름표(`places.json`)는 Overpass API(https://overpass-api.de/, 2026-12-31), 나머지는 모두 Geofabrik의 전국 추출(https://download.geofabrik.de/asia/south-korea.html, 2026-12-29 자료)
- 가공: 512 m 타일로 나누고, 높이 태그가 없는 건물의 높이와 종류를 추정했다. 타일과 `wide.bin`에는 집이 찍히지 않은 골목에 지어낸 건물이 더해져 있다(타일에서는 `BuildingFlag.synthetic`으로 가려낼 수 있다). 이 폴더의 지도 자료는 ODbL의 파생 데이터베이스이며 같은 ODbL로 제공한다.

## 지형 높이

- 쓰인 곳: `v0/bundles/*.bin`의 `ground`와 정점 높이, `v0/wide.bin`의 땅 높이
- 자료: Terrain Tiles(terrarium), https://registry.opendata.aws/terrain-tiles/
- 출처 문구: Terrain Tiles: Mapzen; SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 U.S. National Oceanic and Atmospheric Administration
- 문구의 근거: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- 받은 곳과 날짜: https://s3.amazonaws.com/elevation-tiles-prod/, 2026-12-31
- 가공: 건물 높이가 섞인 봉우리를 깎고 고르게 폈다.
