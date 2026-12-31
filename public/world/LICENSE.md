# 지도 자료의 출처

`public/world/` 아래의 파일은 아래 자료를 `scripts/world/`로 가공해 만들었다. 저장소의 MIT 라이선스가 아니라 각 자료의 조건을 따른다.

## OpenStreetMap

- 쓰인 곳: `v0/tiles/*.bin`(지형 높이 제외), `v0/places.json`
- 저작자: © OpenStreetMap contributors
- 라이선스: Open Database License(ODbL) 1.0. https://www.openstreetmap.org/copyright
- 받은 곳과 날짜: 타일은 Geofabrik의 전국 추출(https://download.geofabrik.de/asia/south-korea.html, 2026-12-29 자료), 이름표는 Overpass API(https://overpass-api.de/, 2026-12-31)
- 가공: 512 m 타일로 나누고, 높이 태그가 없는 건물의 높이와 종류를 추정했다. 집이 찍히지 않은 골목에는 지어낸 건물을 더하고 표시를 달았다. 이 폴더의 타일은 ODbL의 파생 데이터베이스이며 같은 ODbL로 제공한다.

## 지형 높이

- 쓰인 곳: `v0/tiles/*.bin`의 `ground`와 정점 높이
- 자료: Terrain Tiles(terrarium), https://registry.opendata.aws/terrain-tiles/
- 출처 문구: Terrain Tiles: Mapzen; SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 U.S. National Oceanic and Atmospheric Administration
- 문구의 근거: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- 받은 곳과 날짜: https://s3.amazonaws.com/elevation-tiles-prod/, 2026-12-31
- 가공: 건물 높이가 섞인 봉우리를 깎고 고르게 폈다.
