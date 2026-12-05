# 공정위 통신판매사업자 등록상세 API 명세

## 요청 주소
상세기능: 통신판매사업자 등록상세 조회 /getMllBsInfoDetail_4
미리보기 주소: https://apis.data.go.kr/1130000/MllBsDtl_4Service/getMllBsInfoDetail_4?serviceKey=키&pageNo=1&numOfRows=10&resultType=json&opnSn=878675976369799584&prmmiMnno=2021-%EC%84%9C%EC%9A%B8%EA%B0%95%EB%8F%99-0422&brno=1198288946

## 요청변수
| 항목명 | 샘플 | 설명 |
| --- | --- | --- |
| serviceKey | - | 공공데이터포털에서 받은 인증키 |
| pageNo | 1 | 페이지번호 |
| numOfRows | 10 | 한 페이지 결과 수 |
| resultType | json | 결과형식(xml/json) |
| opnSn | 878675976369799584 | 개방일련번호 |
| prmmiMnno | 2021-서울강동-0422 | 인허가관리번호 |
| brno | 1198288946 | 사업자등록번호 |

설명란에는 시도명, 시군구명, 업소상태, 상호명으로도 조회된다고 되어 있으나 요청변수 표에는 없음.

## 실제 응답 예시
{"resultCode":"00","resultMsg":"NORMAL SERVICE","numOfRows":"10","pageNo":"1","totalCount":1,"items":[{"opnSn":"878675976369799584","prmmiYr":"2021","prmmiMnno":"2021-서울강동-0422","ctpvNm":"서울특별시","dclrInstNm":"서울특별시 강동구","operSttusCdNm":"정상영업","smtxTrgtYnCn":"비대상","corpYnNm":"법인","bzmnNm":"서울장애인종합복지관보호작업장","bzmnRgsSttusSeNm":"계속사업자","crno":"1101111111111","brno":"1198288946","telno":"024405880","fxno":"N/A","lctnRnAddr":"서울특별시 강동구 고덕로","lctnAddr":"서울특별시 강동구 고덕동 317 번지 시립서울장애인종합복지관","domnCn":"smartstore.naver.com/paniskuki","opnServerPlaceAladr":"N/A","ntslMthdNm":"02","ntslMthdCn":"인터넷","trtmntPrdlstNm":"08","ntslPrdlstCn":"건강/식품","dclrCn":"N/A","chgCn":"N/A","chgRsnCn":"N/A","tcbizBgngDate":"N/A","tcbizEndDate":"N/A","clsbizDate":"N/A","bsnResmptDate":"N/A","spcssRsnCn":"N/A","dclrDate":"20210201","lctnRnOzip":"05235","rnAddr":"서울특별시 강동구 고덕로","opnMdfcnDt":"20210201000000","prcsDeptDtlNm":"서울특별시 강동구 기획경제국 일자리창출과","prcsDeptAreaNm":"서울특별시 강동구","prcsDeptNm":"일자리창출과","chrgDeptTelno":"02-480-1300","rprsvNm":"김희정","rprsvEmladr":"paniskuki2@naver.com","txtnTypeSeCd":"MAR0001","txtnTypeSeNm":"일반과세자"}]}