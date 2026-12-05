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