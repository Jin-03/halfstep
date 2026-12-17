/**
 * 기본 템플릿 8종. 규칙 엔진도 목표 문장의 키워드로 이 템플릿을 고른다.
 * 큰 흐름 3~5개와 흐름마다 작은 행동 2~4개로 쓴다 [결정 2026-12-17]. 첫 행동은 지금 바로 시작할 수 있을 만큼 작게, 리프마다 예상 시간을 붙인다.
 */
import type { StepDraft } from '../db/ops';

export interface Template {
  id: string;
  title: string;
  /** 목록에 보여 줄 한 줄 설명 */
  summary: string;
  /** 규칙 엔진이 목표 문장에서 찾는 단어 */
  keywords: string[];
  steps: StepDraft[];
}

export const TEMPLATES: readonly Template[] = [
  {
    id: 'exam',
    title: '시험 준비하기',
    summary: '범위 파악부터 마지막 복습까지',
    keywords: ['시험', '자격증', '토익', '토플', '중간고사', '기말', '수능', '고사', '암기', '복습'],
    steps: [
      {
        title: '시험 범위 파악하기',
        children: [
          { title: '시험 범위와 날짜 적어 두기', minutes: 10 },
          { title: '교재와 자료 한곳에 모으기', minutes: 15 },
        ],
      },
      {
        title: '공부 계획 세우기',
        children: [
          { title: '범위를 하루 분량으로 나누기', minutes: 20 },
          { title: '달력에 공부 시간 적기', minutes: 10 },
        ],
      },
      {
        title: '전체 한 번 공부하기',
        children: [
          { title: '첫 단원 읽기', minutes: 40 },
          { title: '모르는 부분 표시하기', minutes: 10 },
          { title: '다음 단원 이어서 읽기', minutes: 40 },
        ],
      },
      {
        title: '기출 문제 풀기',
        children: [
          { title: '기출 문제 구하기', minutes: 10 },
          { title: '시간 재고 풀기', minutes: 60 },
          { title: '틀린 문제 다시 보기', minutes: 30 },
        ],
      },
      {
        title: '시험 전날 마무리하기',
        children: [
          { title: '요약본 훑어보기', minutes: 30 },
          { title: '준비물 챙기기', minutes: 10 },
        ],
      },
    ],
  },
  {
    id: 'exercise',
    title: '운동 습관 만들기',
    summary: '부담 없이 시작해 꾸준히 이어 가기',
    keywords: ['운동', '헬스', '달리기', '러닝', '조깅', '다이어트', '근력', '요가', '필라테스', '수영', '산책', '걷기', '체력'],
    steps: [
      {
        title: '운동 시작 준비하기',
        children: [
          { title: '운동할 요일과 시간 정하기', minutes: 5 },
          { title: '운동복과 신발 꺼내 두기', minutes: 5 },
        ],
      },
      {
        title: '첫 운동 해 보기',
        children: [
          { title: '10분만 가볍게 해 보기', minutes: 10 },
          { title: '끝나고 한 일 기록하기', minutes: 2 },
        ],
      },
      {
        title: '이번 주 3번 해 보기',
        children: [
          { title: '운동할 날 달력에 표시하기', minutes: 5 },
          { title: '표시한 날에 운동하기', minutes: 60 },
          { title: '한 날에 표시 남기기', minutes: 2 },
        ],
      },
      {
        title: '다음 주 계획 세우기',
        children: [
          { title: '힘들었던 점 적기', minutes: 5 },
          { title: '다음 주 시간 조금 늘리기', minutes: 5 },
        ],
      },
    ],
  },
  {
    id: 'writing',
    title: '글 한 편 쓰기',
    summary: '주제 정하기부터 올리기까지',
    keywords: ['글', '블로그', '에세이', '보고서', '리포트', '레포트', '논문', '기사', '원고', '포스팅', '작문', '자소서', '자기소개서'],
    steps: [
      {
        title: '글 주제 정하기',
        children: [
          { title: '쓰고 싶은 이야기 떠오르는 대로 적기', minutes: 5 },
          { title: '하나 골라 한 문장으로 적기', minutes: 10 },
        ],
      },
      {
        title: '자료 모으기',
        children: [
          { title: '참고할 글과 자료 3개 찾기', minutes: 20 },
          { title: '쓸 내용 메모하기', minutes: 15 },
        ],
      },
      {
        title: '초안 쓰기',
        children: [
          { title: '목차 짜기', minutes: 15 },
          { title: '첫 문단만 쓰기', minutes: 15 },
          { title: '본문 쓰기', minutes: 45 },
          { title: '마무리 문단 쓰기', minutes: 15 },
        ],
      },
      {
        title: '다듬어서 올리기',
        children: [
          { title: '소리 내어 읽으며 고치기', minutes: 20 },
          { title: '올리거나 제출하기', minutes: 10 },
        ],
      },
    ],
  },
  {
    id: 'tidy',
    title: '방 정리하기',
    summary: '한 구역씩 비우고 제자리 찾기',
    // 방·집 전체 정리일 때만. "신발장 정리"처럼 대상이 따로 있으면 정리 유형 뼈대({대상})가 더 맞다 (2026-12-14)
    keywords: ['방 정리', '방 청소', '내 방', '집 정리', '집 청소', '집안', '대청소', '책상 정리'],
    steps: [
      {
        title: '눈에 보이는 것부터 치우기',
        children: [
          { title: '쓰레기봉투 하나 준비하기', minutes: 2 },
          { title: '눈에 보이는 쓰레기 버리기', minutes: 10 },
        ],
      },
      {
        title: '구역별로 정리하기',
        children: [
          { title: '책상 위 정리', minutes: 15 },
          { title: '옷 정리', minutes: 20 },
          { title: '바닥 물건 제자리에', minutes: 15 },
        ],
      },
      {
        title: '안 쓰는 물건 내놓기',
        children: [
          { title: '안 쓰는 물건 따로 모으기', minutes: 15 },
          { title: '버릴지 나눌지 정하기', minutes: 5 },
        ],
      },
      {
        title: '바닥 청소하기',
        children: [
          { title: '바닥 쓸거나 청소기 돌리기', minutes: 10 },
          { title: '바닥 닦기', minutes: 10 },
        ],
      },
    ],
  },
  {
    id: 'travel',
    title: '여행 준비하기',
    summary: '일정, 예약, 짐 싸기',
    keywords: ['여행', '휴가', '출장', '캠핑', '해외', '비행기', '숙소', '여권'],
    steps: [
      {
        title: '일정 정하기',
        children: [
          { title: '날짜와 예산 정하기', minutes: 15 },
          { title: '가고 싶은 곳 5군데 적기', minutes: 20 },
        ],
      },
      {
        title: '예약하기',
        children: [
          { title: '교통편 예약', minutes: 30 },
          { title: '숙소 예약', minutes: 30 },
        ],
      },
      {
        title: '챙길 것 확인하기',
        children: [
          { title: '여권과 신분증 확인하기', minutes: 5 },
          { title: '짐 목록 만들기', minutes: 15 },
        ],
      },
      {
        title: '짐 싸기',
        children: [
          { title: '옷과 세면도구 넣기', minutes: 25 },
          { title: '충전기와 약 챙기기', minutes: 10 },
          { title: '목록 보며 빠진 것 확인하기', minutes: 10 },
        ],
      },
    ],
  },
  {
    id: 'moving',
    title: '이사 준비하기',
    summary: '계약 확인부터 전입 신고까지',
    keywords: ['이사', '전세', '월세', '집 구하기', '자취', '입주'],
    steps: [
      {
        title: '이사 계획 세우기',
        children: [
          { title: '계약 내용 확인하기', minutes: 10 },
          { title: '이사 날짜 정하기', minutes: 5 },
          { title: '이사 전에 할 일 적기', minutes: 10 },
        ],
      },
      {
        title: '이사 업체 정하기',
        children: [
          { title: '이사 업체 견적 3곳 받기', minutes: 40 },
          { title: '비교해서 예약하기', minutes: 15 },
        ],
      },
      {
        title: '짐 줄이기',
        children: [
          { title: '버릴 물건 고르기', minutes: 30 },
          { title: '대형 폐기물 신고하기', minutes: 15 },
        ],
      },
      {
        title: '짐 싸기',
        children: [
          { title: '상자와 테이프 준비하기', minutes: 15 },
          { title: '방별로 짐 싸기', minutes: 120 },
        ],
      },
      {
        title: '주소와 요금 옮기기',
        children: [
          { title: '공과금과 인터넷 이전 신청하기', minutes: 30 },
          { title: '전입 신고하기', minutes: 20 },
        ],
      },
    ],
  },
  {
    id: 'presentation',
    title: '발표 준비하기',
    summary: '핵심 메시지, 자료, 연습',
    keywords: ['발표', '프레젠테이션', 'ppt', '피피티', '슬라이드', '세미나', '강연', '면접', '축사', '연설', '스피치'],
    steps: [
      {
        title: '발표 내용 정하기',
        children: [
          { title: '듣는 사람과 발표 시간 확인하기', minutes: 5 },
          { title: '핵심 메시지 한 문장 정하기', minutes: 10 },
          { title: '말할 순서 개요 짜기', minutes: 20 },
        ],
      },
      {
        title: '자료 만들기',
        children: [
          { title: '슬라이드 뼈대 만들기', minutes: 30 },
          { title: '그림과 도표 넣기', minutes: 40 },
        ],
      },
      {
        title: '소리 내어 연습하기',
        children: [
          { title: '처음부터 끝까지 한 번 말해 보기', minutes: 20 },
          { title: '어색한 부분 고치기', minutes: 15 },
        ],
      },
      {
        title: '마지막으로 점검하기',
        children: [
          { title: '시간 재며 다시 연습하기', minutes: 20 },
          { title: '예상 질문과 답 적기', minutes: 15 },
        ],
      },
    ],
  },
  {
    id: 'skill',
    title: '새 기술 배우기',
    summary: '작게 따라 하고 직접 만들어 보기',
    keywords: ['배우기', '배우', '익히', '코딩', '프로그래밍', '언어', '영어', '회화', '일본어', '기타 연습', '피아노', '그림', '강의', '독학', '연습'],
    steps: [
      {
        title: '배울 것 정하기',
        children: [
          { title: '배우고 싶은 이유와 목표 적기', minutes: 10 },
          { title: '입문 자료 하나 고르기', minutes: 20 },
        ],
      },
      {
        title: '첫 주 기초 익히기',
        children: [
          { title: '첫 강의나 첫 장 보기', minutes: 30 },
          { title: '따라 해 보기', minutes: 30 },
          { title: '막힌 점 적어 두기', minutes: 5 },
        ],
      },
      {
        title: '연습 이어 가기',
        children: [
          { title: '연습할 요일과 시간 정하기', minutes: 5 },
          { title: '정한 시간에 한 번 연습하기', minutes: 30 },
        ],
      },
      {
        title: '작은 결과물 하나 만들기',
        children: [
          { title: '무엇을 만들지 정하기', minutes: 10 },
          { title: '직접 만들어 보기', minutes: 60 },
          { title: '막힌 점 정리해 질문하기', minutes: 15 },
        ],
      },
    ],
  },
];
