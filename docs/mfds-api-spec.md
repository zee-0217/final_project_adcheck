# 식약처 API 명세 (식품안전나라 Open API)

## 건강기능식품 품목제조신고(원재료)
- .env 이름: FOODSAFETY_KEY_HFF
- 서비스 ID: C003
- 안내 페이지 주소: https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do
- 요청 주소 예시: http://openapi.foodsafetykorea.go.kr/api/sample/C003/xml/1/5

### 요청 인자
번호	변수명	타입	변수설명	값설명
1	keyId	STRING(필수)	인증키	OpenAPI 에서 발급된 인증키
2	serviceId	STRING(필수)	서비스명	요청대상인 해당 서비스명
3	dataType	STRING(필수)	요청파일 타입	xml : xml파일 , json : json파일
4	startIdx	STRING(필수)	요청시작위치	정수입력
5	endIdx	STRING(필수)	요청종료위치	정수입력
6	CHNG_DT	STRING(선택)	변경일자(YYYYMMDD)	변경일자 기준 이후 자료를 출력한다.
정수입력 : 20170101 (2017년 1월 1일)
7	PRDLST_REPORT_NO	STRING(선택)	품목제조번호	추가 파라미터값
8	PRMS_DT	STRING(선택)	보고일자(YYYYMMDD)	추가 파라미터값
9	PRDLST_NM	STRING(선택)	품목명	추가 파라미터값
10	BSSH_NM	STRING(선택)	업소명	추가 파라미터값
11	LCNS_NO	STRING(선택)	인허가번호	추가 파라미터값

### 출력 항목
번호	항목	설명
1	LCNS_NO	인허가번호
2	BSSH_NM	업소명
3	PRDLST_REPORT_NO	품목제조번호
4	PRDLST_NM	품목명
5	PRMS_DT	보고일자
6	POG_DAYCNT	소비기한
7	DISPOS	성상
8	NTK_MTHD	섭취방법
9	PRIMARY_FNCLTY	주된기능성
10	IFTKN_ATNT_MATR_CN	섭취시주의사항
11	CSTDY_MTHD	보관방법
12	SHAP	형태
13	STDR_STND	기준규격
14	RAWMTRL_NM	원재료
15	CRET_DTM	최초생성일시
16	LAST_UPDT_DTM	최종수정일시
17	PRDT_SHAP_CD_NM	제품형태


## 식품(첨가물)품목제조보고(원재료)
- .env 이름: FOODSAFETY_KEY_FOOD
- 서비스 ID: C002
- 안내 페이지 주소: https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do
- 요청 주소 예시: http://openapi.foodsafetykorea.go.kr/api/sample/C002/xml/1/5

### 요청 인자
번호	변수명	타입	변수설명	값설명
1	keyId	STRING(필수)	인증키	OpenAPI 에서 발급된 인증키
2	serviceId	STRING(필수)	서비스명	요청대상인 해당 서비스명
3	dataType	STRING(필수)	요청파일 타입	xml : xml파일 , json : json파일
4	startIdx	STRING(필수)	요청시작위치	정수입력
5	endIdx	STRING(필수)	요청종료위치	정수입력
6	CHNG_DT	STRING(선택)	변경일자(YYYYMMDD)	변경일자 기준 이후 자료를 출력한다.
정수입력 : 20170101 (2017년 1월 1일)
7	PRDLST_REPORT_NO	STRING(선택)	품목제조번호	추가 파라미터값
8	PRDLST_NM	STRING(선택)	품목명	추가 파라미터값
9	BSSH_NM	STRING(선택)	업소명	추가 파라미터값
10	LCNS_NO	STRING(선택)	인허가번호	추가 파라미터값
11	RAWMTRL_NM	STRING(선택)	원재료명	추가 파라미터값
12	PRMS_DT	STRING(선택)	보고일자	추가 파라미터값
13	PRDLST_DCNM	STRING(선택)	품목유형명	추가 파라미터값

### 출력 항목
번호	항목	설명
1	LCNS_NO	인허가번호
2	BSSH_NM	업소명
3	PRDLST_REPORT_NO	품목제조번호
4	PRMS_DT	보고일자
5	PRDLST_NM	품목명
6	PRDLST_DCNM	품목유형명
7	RAWMTRL_NM	원재료명
8	RAWMTRL_ORDNO	원재료표시순서
9	CHNG_DT	변경일자(YYYYMMDD)
10	ETQTY_XPORT_PRDLST_YN	내수/겸용구분(N:내수, O:겸용)

## 해외직구 위해식품 차단정보
- .env 이름: FOODSAFETY_KEY_BLOCK
- 서비스 ID: I2715
- 안내 페이지 주소: https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do
- 요청 주소 예시: http://openapi.foodsafetykorea.go.kr/api/sample/I2715/xml/1/5

### 요청 인자
번호	변수명	타입	변수설명	값설명
1	keyId	STRING(필수)	인증키	OpenAPI 에서 발급된 인증키
2	serviceId	STRING(필수)	서비스명	요청대상인 해당 서비스명
3	dataType	STRING(필수)	요청파일 타입	xml : xml파일 , json : json파일
4	startIdx	STRING(필수)	요청시작위치	정수입력
5	endIdx	STRING(필수)	요청종료위치	정수입력
6	CRET_DTM	STRING(선택)	등록일자(YYYYMMDD)	추가 파라미터값
7	LAST_UPDT_DTM	STRING(선택)	최종수정일자(YYYYMMDD)	추가 파라미터값
8	PRDT_NM	STRING(선택)	제품명	추가 파라미터값
9	MUFC_NM	STRING(선택)	제조사명	추가 파라미터값
10	MUFC_CNTRY_NM	STRING(선택)	제조국가명	추가 파라미터값
11	INGR_NM_LST	STRING(선택)	위해성분명	추가 파라미터값

### 출력 항목
번호	항목	설명
1	PRDT_NM	제품명
2	MUFC_NM	제조사명
3	MUFC_CNTRY_NM	제조국가명
4	INGR_NM_LST	위해성분명
5	STT_YMD	적용시작일
6	END_YMD	적용종료일
7	CRET_DTM	등록일
8	LAST_UPDT_DTM	최종수정일
9	IMAGE_URL	이미지URL
10	SELF_IMPORT_SEQ	일련번호(고유키값)
11	BARCD_CTN	바코드번호

### 실제 요청 예시 (2026-12-06 직접 확인)
- 제품명 검색: http://openapi.foodsafetykorea.go.kr/api/{KEY}/C003/json/1/5/PRDLST_NM=비타민
### 정상 응답 예시
{"C003":{"total_count":"5000","row":[{"PRDLST_REPORT_NO":"200400150395","SHAP":"","PRMS_DT":"20040302","LAST_UPDT_DTM":"20150522","PRDT_SHAP_CD_NM":"캡슐","LCNS_NO":"20040015039","CRET_DTM":"20150522","PRDLST_NM":"영양칼슘비타민","IFTKN_ATNT_MATR_CN":"물과 함께 섭취한다.1)의약품과 함께 섭취하지 마세요\n2)특이체질 등 알러지 체질의 경우 성분을 확인 후 섭취하세요","BSSH_NM":"고려인삼과학주식회사","STDR_STND":"1. 성상 : 녹색의 경질캅셀로 이미, 이취가 없어야 한다\n2. 대장균군 : 음성\n3. 붕해시험 : 건강기능식품공전 III.2 붕해도 시험의 캅셀제품 시험법에 따라 20분내에 붕해\n4. 칼슘 : 표시량(285.9mg/1500mg)의 80~150%\n5. 비타민B1 : 표시량(1.875mg/1500mg)의 80~180%\n6. 비타민C : 표시량(49.5mg/1500mg)의 80~150%\n7. 판토텐산 칼슘 : 표시량(4.5mg/1500mg)의 80~180%\n8. 나이아신 : 표시량(13.5mg/1500mg)의 80~150%","DISPOS":"불투명의 녹색 경질캅셀","PRIMARY_FNCLTY":"①뼈와 치아 형성에 필요②신경과 근육 기능 유지에 필요③정상적인 혈액응고에 필요④청년기 이전에 적절한 운동과 건강한 식습관을 유지하면서 충분한 칼슘을 섭취하면 향후 골다공증발생의 위험을 감소시킬 수 있음\r\n①탄수화물과 에너지 대사에 필요\r\n①결합조직 형성과 기능유지에 필요②철의 흡수에 필요③유해산소로부터 세포를 보호하는데 필요\r\n①뼈와 치아 형성에 필요②신경과 근육 기능 유지에 필요③정상적인 혈액응고에 필요④청년기 이전에 적절한 운동과 건강한 식습관을 유지하면서 충분한 칼슘을 섭취하면 향후 골다공증발생의 위험을 감소시킬 수 있음\r\n①체내 에너지 생성에 필요","POG_DAYCNT":"제조일로부터 2년","CSTDY_MTHD":"","NTK_MTHD":"1일 3회, 1회2캡슐(250mg/1캡슐) 식전 또는 식후에 물과 함께 섭취","RAWMTRL_NM":"유청칼슘(칼슘함량20%이상), 비타민B1질산염, 비타민C(함량 100%), 판토텐산칼슘, 나이아신(함량 100%), 카제인포스포펩타이드(c.pp)"},{"PRDLST_REPORT_NO":"200400150396","SHAP":"","PRMS_DT":"20040302","LAST_UPDT_DTM":"20150522","PRDT_SHAP_CD_NM":"캡슐","LCNS_NO":"20040015039","CRET_DTM":"20150522","PRDLST_NM":"해조칼슘비타민","IFTKN_ATNT_MATR_CN":"물과 함께 섭취한다.1)의약품과 함께 섭취하지 마세요\n2)특이체질 등 알러지 체질의 경우 성분을 확인 후 섭취하세요","BSSH_NM":"고려인삼과학주식회사","STDR_STND":"1. 성상 : 백색의 경질캅셀로 이미, 이취가 없어야 한다\n2. 대장균군 : 음성\n3. 붕해시험 : 건강기능식품공전 III.2 붕해도 시험의 캅셀제품 시험법에 따라 20분내에 붕해\n4. 칼슘 : 표시량(426.2mg/1500mg)의 80~150%\n5. 비타민B1 : 표시량(1.875mg/1500mg)의 80~180%\n6. 비타민C : 표시량(57mg/1500mg)의 80~150%\n7. 판토텐산 칼슘 : 표시량(6mg/1500mg)의 80~180%\n8. 나이아신 : 표시량(13.5mg/1500mg)의 80~150%","DISPOS":"백색의 경질캅셀","PRIMARY_FNCLTY":"①뼈와 치아 형성에 필요②신경과 근육 기능 유지에 필요③정상적인 혈액응고에 필요④청년기 이전에 적절한 운동과 건강한 식습관을 유지하면서 충분한 칼슘을 섭취하면 향후 골다공증발생의 위험을 감소시킬 수 있음\r\n①탄수화물과 에너지 대사에 필요\r\n①결합조직 형성과 기능유지에 필요②철의 흡수에 필요③유해산소로부터 세포를 보호하는데 필요\r\n①뼈와 치아 형성에 필요②신경과 근육 기능 유지에 필요③정상적인 혈액응고에 필요④청년기 이전에 적절한 운동과 건강한 식습관을 유지하면서 충분한 칼슘을 섭취하면 향후 골다공증발생의 위험을 감소시킬 수 있음\r\n①체내 에너지 생성에 필요","POG_DAYCNT":"제조일로부터 2년","CSTDY_MTHD":"","NTK_MTHD":"1일 3회, 1회 2캡슐(250mg/1캡슐) 식전 또는 식후에 물과 함께 섭취","RAWMTRL_NM":"나이아신(함량100%), 해조칼슘(칼슘함량30%이상), 비타민B1질산염, 비타민C(함량 100%), 판토텐산칼슘, 카제인포스포펩타이드(C.P.P)"},{"PRDLST_REPORT_NO":"2004001503956","SHAP":"","PRMS_DT":"20051202","LAST_UPDT_DTM":"20180206","PRDT_SHAP_CD_NM":"정","LCNS_NO":"20040015039","CRET_DTM":"20150522","PRDLST_NM":"밝은사랑비타민A","IFTKN_ATNT_MATR_CN":"① 섭취시 정제가 기도에 걸릴수 있으니 유의하시기 바랍니다.","BSSH_NM":"고려인삼과학주식회사","STDR_STND":"1.성상:분홍색의 정제로서 이미,이취가 없어야 함\n2. 비타민A: 표시량 410.4ugRE/1,800mg의 80~150%\n3. 대장균군:음성\n4. 붕해도: 건강기능식품공전 III. 2 붕해도 시험의 제피정제 시험법에 따라 60분내에 붕해","DISPOS":"분홍색의 정제","PRIMARY_FNCLTY":"①어두운 곳에서 시각 적응을 위해 필요②피부와 점막을 형성하고 기능을 유지하는데 필요③상피세포의 성장과 발달에 필요","POG_DAYCNT":"제조일로부터 2년","CSTDY_MTHD":"직사광선을 피하여 서늘한 곳에 보관·유통","NTK_MTHD":"1일3회 1회 1정(600mg/1정)물과 함께 섭취","RAWMTRL_NM":"분말비타민A(비타민A로서 9.75%함유), 정제포도당, 딸기맛분말\u003c딸기엑기스분말 45%, 백설탕 40%, 덱스트린 10%, 구연산 4.4%, 스테비오사이드 0.5%, 잔탄검 0.1% 계100%\u003e, 자일리톨, 태극삼분말, 딸기엑기스분말\u003c딸기엑기스93%, 덱스트린 7% 계100%\u003e, 말토덱스트린, 구연산, 비타민C, 결정셀룰로오스, 딸기향분말딸기향키베이스 〔에틸부티레이트 23%, 에틸2-메틸부티레이트 6.6%, 에틸 메틸페닐글리세테이트 3.8%, 에틸이소발레르에이트0.6%,이소아밀 이소발레르에이트 2.7%,  벤질프로피오네  , 베타카로틴분말(베타카로틴 1.1, 아라비아검 45, 설탕 45, 정제수 5, 대두유 2.7, 토코페롤(혼합형) 0.4, 구연산 0.4, 비타민C 0.4), 스테아린산마그네슘, 당귀추출분말(당귀추출분말 30, 덱스트린 70), 감초추출분말(감초추출분말 40, 덱스트린 60), 결명자추출분말(결명자추출분말 40, 덱스트린 60), 아스파탐(페닐알라닌함유)"},{"PRDLST_REPORT_NO":"2004001503973","SHAP":"","PRMS_DT":"20070122","LAST_UPDT_DTM":"20150522","PRDT_SHAP_CD_NM":"캡슐","LCNS_NO":"20040015039","CRET_DTM":"20150522","PRDLST_NM":"해포린골드비타민(HEPOLIN GOLD VITAMIN, 전량수출용)","IFTKN_ATNT_MATR_CN":"섭취시 위장장애, 소화불량, 이상반응 등의 증상이 있을 경우 섭취를 중단한다. PTP 개봉시 다칠 염려가 있으므로 주의하십시오.","BSSH_NM":"고려인삼과학주식회사","STDR_STND":"1.성상: 황색유동액을 내용물로 한 갈색연질캅셀 으로서 이미,이취가 없어야 함\n2.비타민B1: 표시량 9.72mg/1,620mg의 80~180%\n3. 대장균군:음성\n4. 붕해도: 건강기능식품공전 III.2. 붕해도 시험의 캅셀제품 시험법에 따라 20분내에 붕해","DISPOS":"이미, 이취가 없고 고유의 향미가 있는 황색 유동액을 내용물로 한 노란색/적색의 연질캅셀","PRIMARY_FNCLTY":"①탄수화물과 에너지 대사에 필요","POG_DAYCNT":"제조일로부터36개월","CSTDY_MTHD":"연질캅셀은 수분, 열에 의한 영향에 민감하므로 열원이나 직사광선을 피해 서늘한 곳에 보관 한다. 어린이의 손이 닿지 않는 곳에 보관한다.","NTK_MTHD":"1일 2회, 1회1캅셀(810mg/1캅셀) 물과 함께 섭취하세요","RAWMTRL_NM":"비타민B1질산염(비타민B1으로81.0 %), 젤라틴, 글리세린, 소르비톨, 에틸바닐린, 이산화티타늄, 식용색소황색4호, 식용색소적색3호, 식용색소적색40호, 식용색소청색1호, 대두유, 밀크씨슬추출물분말, 황납, 대두레시틴, 판토텐산칼슘,  니코틴산아미드(나이아신으로97.0%), 비타민B2(Ribofavin 98.0%이상), 비타민B6염산염(비타민B6로서 82.0 %), 비타민B12"},{"PRDLST_REPORT_NO":"2004001516234","SHAP":"","PRMS_DT":"20070306","LAST_UPDT_DTM":"20150522","PRDT_SHAP_CD_NM":"정","LCNS_NO":"20040015162","CRET_DTM":"20150522","PRDLST_NM":"츄어블멀티비타민","IFTKN_ATNT_MATR_CN":"알레르기가 있으신 분은 섭취시 주의","BSSH_NM":"(주)허브큐어","STDR_STND":"1, 성상: 연한 분홍색의 원형정제로서 이미, 이취가 없어야 함.\n2. 비타민A : 표시량(188.5ugRE/1500mg)의 80~150%\n3. 비타민B1: 표시량(0.51mg/1500mg)의 80~180%\n4. 비타민B2: 표시량(0.51mg/1500mg)의 80~180%\n5 비타민B12: 표시량(0.27ug/1500mg)의 80~180%\n6. 비타민D: 표시량(0.5ug/1500mg)의 80~180%\n7. 대장균군 : 음성","DISPOS":"연한 분홍색의 원형 정제","PRIMARY_FNCLTY":"①어두운 곳에서 시각 적응을 위해 필요②피부와 점막을 형성하고 기능을 유지하는데 필요③상피세포의 성장과 발달에 필요\r\n①탄수화물과 에너지 대사에 필요\r\n①체내 에너지 생성에 필요\r\n①정상적인 엽산 대사에 필요\r\n①칼슘과 인이 흡수되고 이용되는데 필요 ②뼈의 형성과 유지에 필요","POG_DAYCNT":"제조일로부터 2년","CSTDY_MTHD":"고온 다습, 직사광선을 피하고 건냉소에 보관한다.","NTK_MTHD":"1일 3회 1회 1정씩 씹어서 섭취","RAWMTRL_NM":"비타민B1(비타민B1-98.5%), 비타민B12(비타민B12 0.1%), 비타민A(비타민A11.5%)  , 비타민B2(비타민B2-99.0%), 비타민D3(비타민D3 0.25%), 석류추출분말(석류추출물(고형분100%)50%,덱스트린50%), 에리스리톨, 결정과당, 프락토올리고당, 건조효모, 비타민C, 초유분말, 스테아린산마그네슘, 효소처리스테비아, L-메티오닌, 딸기엑기스분말[딸기엑기스(고형분 30%) 93%, 덱스트린 7%], 말티톨시럽분말, 자일리톨, 포도당, 결정셀룰로오스, 구연산, 클로렐라추출물, 혼합유산균분말[혼합유산균분말(Lactobacillus acidophilus,          Bifidobacterium longum, Bifidobacterium bifidum, 1x10,000,000,000)10%, 식물성분말크림(물엿61.65%, 정제가공유지 32%, 카제인나트륨2.25%, 제이인산  , 베타싸이클로덱스트린, 비타민 E혼합제제(DL-알파토코페롤50%, 옥테닐호박산나트륨전분24.5%, 말토덱스트린 24.5%, 이산화규소1%), 산화마그네슘, L-라이신염산염, 딸기맛분말(트레할로스 32.75%, 이소말트 30%, 덱스트린 19.6%, 딸기엑기스분말 15.1%, 구연산 2%, 비타민 C 0.3%, 스테비오사이드 0.15%, 정제염 0.1%)"}],"RESULT":{"MSG":"정상처리되었습니다.","CODE":"INFO-000"}}}
### 자료 없음 응답
{"C003":{"total_count":"0","RESULT":{"MSG":"해당하는 데이터가 없습니다.","CODE":"INFO-200"}}}
### 오류 응답
{"C003":{"total_count":"","RESULT":{"MSG":"인증키가 유효하지 않습니다. 인증키가 없는 경우,  홈페이지에서 인증키를 신청하십시오.","CODE":"INFO-100"}}}

### 실제 요청 예시 (2026-12-06 직접 확인)
- 제품명 검색: http://openapi.foodsafetykorea.go.kr/api/{KEY}/C002/json/1/5/PRDLST_NM=새우깡
### 정상 응답 예시
{"C002":{"total_count":"25","row":[{"RAWMTRL_ORDNO":"1,2,3,4,5,6,7,8","PRDLST_REPORT_NO":"19720154001507","PRMS_DT":"20240419","LCNS_NO":"19720154001","PRDLST_NM":"고추장새우깡","ETQTY_XPORT_PRDLST_YN":"N","BSSH_NM":"(주)농심","PRDLST_DCNM":"과자","CHNG_DT":"20240424","RAWMTRL_NM":"곡류가공품, 미강유(현미유), 팜유류, 향미유, 참기름, 혼합제제, 복합조미식품, 정제수"},{"RAWMTRL_ORDNO":"10,9,8,7,1","PRDLST_REPORT_NO":"19760342001384","PRMS_DT":"20180518","LCNS_NO":"19760342001","PRDLST_NM":"깐풍새우깡","ETQTY_XPORT_PRDLST_YN":"N","BSSH_NM":"(주)농심","PRDLST_DCNM":"과자","CHNG_DT":"20180519","RAWMTRL_NM":"향미유, 복합조미식품, 팜유류, 미강유(현미유), 곡류가공품"},{"RAWMTRL_ORDNO":"6,5,4,3,2,1","PRDLST_REPORT_NO":"20130368394175","PRMS_DT":"20260901","LCNS_NO":"20130368394","PRDLST_NM":"냉동리얼새우깡","ETQTY_XPORT_PRDLST_YN":"N","BSSH_NM":"에스엠푸드코리아(주)","PRDLST_DCNM":"기타 수산물가공품","CHNG_DT":"20260904","RAWMTRL_NM":"감자전분, 대두단백, 정제소금, 백설탕, 밀가루, 새우"},{"RAWMTRL_ORDNO":"6,5,4,3,2,1","PRDLST_REPORT_NO":"20190144840104","PRMS_DT":"20230201","LCNS_NO":"20190144840","PRDLST_NM":"맛샘 국내산 리얼 새우깡","ETQTY_XPORT_PRDLST_YN":"O","BSSH_NM":"초산씨푸드(주)","PRDLST_DCNM":"기타 수산물가공품","CHNG_DT":"20230202","RAWMTRL_NM":"복합조미식품, 콩기름(대두유), 곡류가공품, 전분가공품, 정제수, 새우"},{"RAWMTRL_ORDNO":"5,4,3,2,1","PRDLST_REPORT_NO":"19720154001458","PRMS_DT":"20200827","LCNS_NO":"19720154001","PRDLST_NM":"매운새우깡","ETQTY_XPORT_PRDLST_YN":"N","BSSH_NM":"(주)농심","PRDLST_DCNM":"과자","CHNG_DT":"20200828","RAWMTRL_NM":"향미유, 기타가공품, 팜유, 미강유(현미유), 곡류가공품"}],"RESULT":{"MSG":"정상처리되었습니다.","CODE":"INFO-000"}}}
### 자료 없음 응답
{"C002":{"total_count":"0","RESULT":{"MSG":"해당하는 데이터가 없습니다.","CODE":"INFO-200"}}}
### 오류 응답
{"C002":{"total_count":"","RESULT":{"MSG":"인증키가 유효하지 않습니다. 인증키가 없는 경우,  홈페이지에서 인증키를 신청하십시오.","CODE":"INFO-100"}}}

### 실제 요청 예시 (2026-12-06 직접 확인)
- 제품명 검색: http://openapi.foodsafetykorea.go.kr/api/{KEY}/I2715/json/1/5/PRDT_NM=PartySmart
- 제품명 항목 이름: PRDT_NM (요청 주소 끝에 /PRDT_NM=값, 이름 일부만 넣어도 검색됨)
- 응답 항목 대응: 제품명 PRDT_NM, 제조사 MUFC_NM, 검출 성분 INGR_NM_LST, 차단 시작일 STT_YMD, 제조국 MUFC_CNTRY_NM
### 정상 응답 예시
{"I2715":{"total_count":"2","row":[{"LAST_UPDT_DTM":"20261201","CRET_DTM":"20261201","SELF_IMPORT_SEQ":"20260214","PRDT_NM":"PartySmart HANGOVER PREVENTION FOR A BETTER MORNING 12 CAPSULES","INGR_NM_LST":"Andrographis","MUFC_CNTRY_NM":"미국","STT_YMD":"20261201","BARCD_CTN":"8901138010171","END_YMD":"20291231","MUFC_NM":"Himalaya Wellness Company","IMAGE_URL":"http://coop.foodsafetykorea.go.kr/open/commonfileView.do?self_import_seq\u003d20260214\u0026atch_file_seq\u003d2727169\u0026prgr_idntfc_grp\u003dSELFIMPORTCUS, http://coop.foodsafetykorea.go.kr/open/commonfileView.do?self_import_seq\u003d20260214\u0026atch_file_seq\u003d2727170\u0026prgr_idntfc_grp\u003dSELFIMPORTCUS"},{"LAST_UPDT_DTM":"20261201","CRET_DTM":"20261201","SELF_IMPORT_SEQ":"20260213","PRDT_NM":"PartySmart HANGOVER PREVENTION FOR A BETTER MORNING 5X5 CAPSULES","INGR_NM_LST":"Andrographis, Phyllanthus amarus","MUFC_CNTRY_NM":"미국","STT_YMD":"20261201","BARCD_CTN":"8901138817060","END_YMD":"20291231","MUFC_NM":"Himalaya Wellness Company","IMAGE_URL":"http://coop.foodsafetykorea.go.kr/open/commonfileView.do?self_import_seq\u003d20260213\u0026atch_file_seq\u003d2727167\u0026prgr_idntfc_grp\u003dSELFIMPORTCUS, http://coop.foodsafetykorea.go.kr/open/commonfileView.do?self_import_seq\u003d20260213\u0026atch_file_seq\u003d2727168\u0026prgr_idntfc_grp\u003dSELFIMPORTCUS"}],"RESULT":{"MSG":"정상처리되었습니다.","CODE":"INFO-000"}}}
### 자료 없음 응답
{"I2715":{"total_count":"0","RESULT":{"MSG":"해당하는 데이터가 없습니다.","CODE":"INFO-200"}}}
### 오류 응답
{"I2715":{"total_count":"","RESULT":{"MSG":"인증키가 유효하지 않습니다. 인증키가 없는 경우,  홈페이지에서 인증키를 신청하십시오.","CODE":"INFO-100"}}}