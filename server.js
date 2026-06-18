import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// ──────────────────────────────────────────────────────────────
// 환경변수
// ──────────────────────────────────────────────────────────────
const TOKEN = process.env.MCP_API_TOKEN;
const BASE = process.env.INVENTORY_API_BASE || "http://192.168.0.210:3000";

if (!TOKEN) {
  // 토큰이 없어도 서버는 뜨게 하되, 경고는 남긴다.
  console.error(
    "[vanam-erp-mcp] 경고: MCP_API_TOKEN 환경변수가 설정되지 않았습니다. " +
      "재고앱 내부 API 인증이 실패할 수 있습니다."
  );
}

const EQUIP_TOKEN = process.env.EQUIP_MCP_TOKEN;
const EQUIP_BASE = process.env.EQUIP_API_BASE || "http://192.168.0.210:3003";

if (!EQUIP_TOKEN) {
  console.error(
    "[vanam-erp-mcp] 경고: EQUIP_MCP_TOKEN 환경변수가 설정되지 않았습니다. " +
      "장비앱 내부 API 인증이 실패할 수 있습니다."
  );
}

const HR_TOKEN = process.env.HR_MCP_TOKEN;
const HR_BASE = process.env.HR_API_BASE || "http://192.168.0.210:3998";

if (!HR_TOKEN) {
  console.error(
    "[vanam-erp-mcp] 경고: HR_MCP_TOKEN 환경변수가 설정되지 않았습니다. " +
      "HR앱 내부 API 인증이 실패할 수 있습니다."
  );
}

// ──────────────────────────────────────────────────────────────
// 공용 호출 헬퍼: 재고앱 내부 API 호출
//   - 실패해도 throw 하지 않고 { error, detail } 객체를 반환한다.
// ──────────────────────────────────────────────────────────────
async function callInternalApi(path) {
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      let detail;
      try {
        detail = await res.text();
      } catch {
        detail = "(본문을 읽을 수 없음)";
      }
      return { error: res.status, detail };
    }

    return await res.json();
  } catch (err) {
    // 네트워크 오류 / 타임아웃 등
    return { error: "network", detail: String(err?.message || err) };
  }
}

// 공용 호출 헬퍼: 장비앱 내부 API 호출 (callInternalApi와 동일, BASE/TOKEN만 장비용)
async function callEquipApi(path) {
  try {
    const res = await fetch(`${EQUIP_BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${EQUIP_TOKEN}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      let detail;
      try {
        detail = await res.text();
      } catch {
        detail = "(본문을 읽을 수 없음)";
      }
      return { error: res.status, detail };
    }
    return await res.json();
  } catch (err) {
    return { error: "network", detail: String(err?.message || err) };
  }
}

// 공용 호출 헬퍼: HR앱 내부 API 호출 (callEquipApi와 동일, BASE/TOKEN만 HR용)
async function callHrApi(path) {
  try {
    const res = await fetch(`${HR_BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${HR_TOKEN}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      let detail;
      try {
        detail = await res.text();
      } catch {
        detail = "(본문을 읽을 수 없음)";
      }
      return { error: res.status, detail };
    }
    return await res.json();
  } catch (err) {
    return { error: "network", detail: String(err?.message || err) };
  }
}

// ──────────────────────────────────────────────────────────────
// MCP 서버
// ──────────────────────────────────────────────────────────────
const server = new Server(
  {
    name: "vanam-erp-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// 도구 정의
const TOOLS = [
  {
    name: "search_items",
    description:
      "재고 품목을 이름이나 코드로 검색한다. 예: 'VO2', '타겟'. 품목의 id, code, name, category를 반환한다. 재고 수량을 알려면 이 도구로 먼저 품목 id를 찾은 뒤 get_stock을 호출하라.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "검색어 (품목 이름이나 코드의 일부)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_stock",
    description:
      "특정 품목의 현재 재고 수량을 조회한다. 품목 id가 필요하다(search_items로 먼저 찾을 것). itemCode, itemName, currentQty를 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        itemId: {
          type: "number",
          description: "품목 id",
        },
      },
      required: ["itemId"],
    },
  },
  {
    name: "list_categories",
    description:
      "재고 품목의 카테고리(분류) 목록과 부모-자식 계층 구조를 조회한다. 인자가 필요 없다. 예: '카테고리 뭐뭐 있어?', '분류 보여줘'. 각 카테고리의 id, 이름, 부모 관계를 반환한다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_inbound_lots",
    description:
      "특정 품목의 입고 건별 잔여 수량(어느 입고분이 얼마나 남았는지)을 조회한다. 품목 id가 필요하다(search_items로 먼저 찾을 것). 예: 'VO2 2인치 입고 내역 보여줘', '이 품목 어느 입고분이 남았어?'. 입고번호(txNo), 입고일, 잔여수량, 위치 등을 반환한다. 단순 총 재고량만 알고 싶으면 get_stock을 써라.",
    inputSchema: {
      type: "object",
      properties: {
        itemId: {
          type: "number",
          description: "품목 id",
        },
      },
      required: ["itemId"],
    },
  },
  {
    name: "lookup_barcode",
    description:
      "바코드 문자열로 품목 정보를 조회한다. 예: 바코드 'T2VO20125-69-50'이 무슨 품목인지 확인. 품목 id, 코드, 이름, 카테고리, 입고참조번호(refTxNo)를 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "바코드 문자열",
        },
      },
      required: ["code"],
    },
  },
  {
    name: "list_locations",
    description:
      "재고 입출고 시 사용하는 위치(창고/장소) 목록을 조회한다. 인자가 필요 없다. 사용자가 '본사', '공덕' 같은 위치 이름을 말하면 이 도구로 해당 위치의 id를 찾아라(입고/출고 처리에는 위치 이름이 아니라 위치 id가 필요하다). 예: '위치 목록 보여줘', 또는 입고 처리 전 위치 이름을 id로 변환할 때. 각 위치의 id와 이름을 반환한다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_items_by_category",
    description:
      "특정 카테고리(분류)에 속한 품목 목록을 조회한다. 사용자가 '가스에 뭐 있어?', '타겟 품목 보여줘', '기자재 종류' 처럼 분류 안의 품목들을 알고 싶어할 때 사용한다. 카테고리 이름(예: '가스', '타겟', '기자재/소모품', 'ALD')을 인자로 받는다. search_items는 품목 이름으로 검색하지만, 이 도구는 분류로 품목을 나열한다. 분류 이름을 모르면 list_categories로 먼저 확인하라. 각 품목의 id, 코드, 이름을 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "카테고리 이름",
        },
      },
      required: ["category"],
    },
  },
  {
    name: "search_partners",
    description:
      "거래처(공급처/고객)를 이름으로 검색한다. 예: '한국가스', 'OO상사'. 거래처의 id와 name을 반환한다. 입고/출고 처리 시 거래처 이름을 id로 변환할 때 사용한다(처리에는 거래처 이름이 아니라 거래처 id가 필요하다). 거래처 이름 일부만으로도 검색된다.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "거래처 이름의 일부",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "search_users",
    description:
      "사내 사용자(직원)를 이름으로 검색한다. 재고 불출 시 '누구에게 불출하는지'(불출받는 사람)를 지정할 때 사용한다. 사용자가 사람 이름을 말하면 이 도구로 조회해 user id를 얻는다(불출 처리에는 이름이 아니라 user id가 필요하다). 각 사용자의 id와 name을 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "사람 이름의 일부",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "list_tx_reasons",
    description:
      "재고 출고/불출 시 사용하는 사유 목록을 조회한다. 인자가 필요 없다. 사용자가 출고/불출 사유를 말하면 이 목록에서 맞는 사유의 id를 찾아라(처리에는 사유 이름이 아니라 사유 id가 필요하다). 각 사유의 id와 name을 반환한다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_equipment",
    description:
      "회사 장비(설비) 목록을 조회한다. 인자가 필요 없다. 예: '장비 뭐 있어?', '설비 목록'. 각 장비의 id, 이름(name), 분류(category), 벤트/클리닝 대상 여부, 점검 주기를 반환한다. 특정 장비의 이력을 보려면 이 도구로 이름을 확인한 뒤 list_equipment_logs를 호출하라.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_equipment_status",
    description:
      "전체 장비의 점검(PM) 현황을 조회한다. 인자가 필요 없다. 예: '벤트 점검 필요한 장비 있어?', '미해결 수리 몇 건?', '장비 상태 알려줘'. 각 장비의 벤트/클리닝 점검 상태(정상/점검 임박/점검 필요), 마지막 벤트·클리닝 날짜, 미해결 수리 건수·내용을 반환한다. 전체 요약(미해결 수리 총합, 점검 이슈 장비 수)도 포함된다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_equipment_logs",
    description:
      "장비 이력을 조회한다. 수리(repair)·벤트(vent)·클리닝(cleaning) 기록이다. 예: 'CH1 Sputter 최근 이력', '진행중인 수리 목록'. 장비 이름(equipment)으로 필터하면 서버가 자동으로 해당 장비를 찾는다. 이벤트 종류(eventType: repair/vent/cleaning)와 상태(status: 처리중/완료)로도 필터 가능. 각 이력의 장비명, 종류, 상태, 발생일, 작업자, 증상/내용, 교체부품 등을 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        equipment: { type: "string", description: "장비 이름(일부). 예: 'CH1', 'ALD'. 생략 가능(전체)." },
        eventType: { type: "string", description: "이벤트 종류: 'repair'/'vent'/'cleaning'. 생략 가능." },
        status: { type: "string", description: "상태: '처리중' 또는 '완료'. 생략 가능." },
      },
      required: [],
    },
  },
  {
    name: "list_employees",
    description:
      "근태(HR) 시스템에 등록된 직원을 이름이나 사번으로 검색한다. (재고 거래 담당자가 아니라 인사/근태 대상 직원이다.) 인자 search를 생략하면 활성 직원 전체를 반환한다. 각 직원의 id, 사번(employeeNo), 이름(name), 부서(departmentName), 직급(positionName)을 반환한다.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "직원 이름 또는 사번의 일부. 생략 가능(전체)." },
      },
      required: [],
    },
  },
  {
    name: "list_attendance_categories",
    description:
      "근태 항목(휴가·외근·병가 등 근태 신청 종류) 목록을 조회한다. 인자가 필요 없다. 예: '근태 항목 뭐 있어?', '휴가 종류 알려줘'. 각 항목의 id, 코드(code), 이름(name), 유형(type), 승인필요 여부를 반환한다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_external_work",
    description:
      "전사 외근(EXTERNAL_WORK) 신청 목록을 조회한다. 인자가 필요 없다. 예: '외근 신청 현황', '외근 누가 신청했어?'. 최근 신청부터 반환하며 각 건의 신청자(employeeName), 부서(departmentName), 외근 기간(startDate~endDate), 상태(status)를 포함한다.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
];

// 텍스트 응답 헬퍼
function textResult(text) {
  return { content: [{ type: "text", text }] };
}

// ListTools 핸들러
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools: TOOLS };
});

// CallTool 핸들러
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "search_items") {
      const query = args?.query;
      if (typeof query !== "string" || query.trim() === "") {
        return textResult("오류: 'query'(검색어)는 필수이며 비어 있을 수 없습니다.");
      }

      const data = await callInternalApi(
        `/api/internal/items?search=${encodeURIComponent(query)}`
      );

      if (data && data.error !== undefined) {
        return textResult(
          `품목 검색 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      // 결과 배열 기대. 일부 API는 { items: [...] } 형태일 수 있어 방어적으로 처리.
      const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];

      if (items.length === 0) {
        return textResult(`검색 결과 없음 (검색어: "${query}")`);
      }

      const lines = items.map(
        (it) =>
          `id=${it.id}, code=${it.code}, name=${it.name}, category=${it.category}`
      );
      return textResult(
        `검색 결과 ${items.length}건 (검색어: "${query}"):\n` + lines.join("\n")
      );
    }

    if (name === "get_stock") {
      const itemId = args?.itemId;
      if (typeof itemId !== "number" || Number.isNaN(itemId)) {
        return textResult("오류: 'itemId'(품목 id)는 필수이며 숫자여야 합니다.");
      }

      const data = await callInternalApi(
        `/api/internal/stock?itemId=${encodeURIComponent(itemId)}`
      );

      if (data && data.error !== undefined) {
        if (data.error === 404) {
          return textResult(`해당 품목 없음 (itemId=${itemId})`);
        }
        return textResult(
          `재고 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      return textResult(
        `재고 조회 결과 (itemId=${itemId}):\n` +
          `itemCode=${data.itemCode}, itemName=${data.itemName}, currentQty=${data.currentQty}`
      );
    }

    if (name === "list_categories") {
      const data = await callInternalApi("/api/internal/categories");

      if (data && data.error !== undefined) {
        return textResult(
          `카테고리 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const categories = Array.isArray(data)
        ? data
        : Array.isArray(data?.categories)
        ? data.categories
        : [];

      if (categories.length === 0) {
        return textResult("카테고리 없음");
      }

      // 부모-자식 트리 구성
      const childrenByParent = new Map();
      for (const cat of categories) {
        const key = cat.parentId === null || cat.parentId === undefined ? "root" : cat.parentId;
        if (!childrenByParent.has(key)) {
          childrenByParent.set(key, []);
        }
        childrenByParent.get(key).push(cat);
      }

      const lines = [];
      const renderTree = (parentKey, depth) => {
        const children = childrenByParent.get(parentKey) || [];
        for (const cat of children) {
          lines.push(`${"  ".repeat(depth)}- ${cat.name} (id=${cat.id})`);
          renderTree(cat.id, depth + 1);
        }
      };
      renderTree("root", 0);

      return textResult(
        `카테고리 목록 (총 ${categories.length}개):\n` + lines.join("\n")
      );
    }

    if (name === "list_inbound_lots") {
      const itemId = args?.itemId;
      if (typeof itemId !== "number" || Number.isNaN(itemId)) {
        return textResult("오류: 'itemId'(품목 id)는 필수이며 숫자여야 합니다.");
      }

      const data = await callInternalApi(
        `/api/internal/inbound-lots?itemId=${encodeURIComponent(itemId)}`
      );

      if (data && data.error !== undefined) {
        return textResult(
          `입고 잔여 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const lots = Array.isArray(data)
        ? data
        : Array.isArray(data?.lots)
        ? data.lots
        : [];

      if (lots.length === 0) {
        return textResult(`잔여 입고분 없음 (itemId=${itemId})`);
      }

      const hasValue = (v) => v !== null && v !== undefined && v !== "";

      const lines = lots.map((lot) => {
        let line = `- txNo=${lot.txNo}, 입고일=${lot.txDate}, 잔여=${lot.remainQty}, 위치=${lot.locationName}`;
        if (hasValue(lot.unitPrice)) {
          line += `, 단가=${lot.unitPrice}`;
          if (hasValue(lot.currency)) {
            line += ` ${lot.currency}`;
          }
        }
        if (hasValue(lot.partnerName)) {
          line += `, 거래처=${lot.partnerName}`;
        }
        if (hasValue(lot.memo)) {
          line += `, 메모=${lot.memo}`;
        }
        return line;
      });

      const first = lots[0];
      let header = `입고 건별 잔여 (itemId=${itemId}`;
      if (hasValue(first.itemCode) || hasValue(first.itemName)) {
        const codePart = hasValue(first.itemCode) ? first.itemCode : "";
        const namePart = hasValue(first.itemName) ? first.itemName : "";
        const label = [codePart, namePart].filter((p) => p !== "").join(" ");
        header += `, ${label}`;
      }
      header += `, 총 ${lots.length}건):`;

      return textResult(header + "\n" + lines.join("\n"));
    }

    if (name === "lookup_barcode") {
      const code = args?.code;
      if (typeof code !== "string" || code.trim() === "") {
        return textResult("오류: 'code'(바코드)는 필수이며 비어 있을 수 없습니다.");
      }

      const data = await callInternalApi(
        `/api/internal/barcode?code=${encodeURIComponent(code)}`
      );

      if (data && data.error !== undefined) {
        if (data.error === 404) {
          return textResult(`해당 바코드 없음 (code=${code})`);
        }
        return textResult(
          `바코드 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      return textResult(
        `바코드 조회 결과 (code=${code}):\n` +
          `itemId=${data.itemId}, code=${data.itemCode}, name=${data.itemName}, category=${data.category}, 입고참조=${data.refTxNo}`
      );
    }

    if (name === "list_locations") {
      const data = await callInternalApi("/api/internal/locations");

      if (data && data.error !== undefined) {
        return textResult(
          `위치 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const locations = Array.isArray(data)
        ? data
        : Array.isArray(data?.locations)
        ? data.locations
        : [];

      if (locations.length === 0) {
        return textResult("등록된 위치 없음");
      }

      const lines = locations.map((loc) => `- ${loc.name} (id=${loc.id})`);

      return textResult(
        `위치 목록 (총 ${locations.length}개):\n` + lines.join("\n")
      );
    }

    if (name === "list_items_by_category") {
      const category = args?.category;
      if (typeof category !== "string" || category.trim() === "") {
        return textResult("카테고리 이름이 필요합니다");
      }

      const data = await callInternalApi(
        `/api/internal/items?category=${encodeURIComponent(category)}`
      );

      if (data && data.error !== undefined) {
        return textResult(
          `카테고리별 품목 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const items = Array.isArray(data)
        ? data
        : Array.isArray(data?.items)
        ? data.items
        : [];

      if (items.length === 0) {
        return textResult(`'${category}' 분류에 품목이 없습니다.`);
      }

      const MAX = 50;
      const shown = items.slice(0, MAX);
      const lines = shown.map(
        (it) => `- id=${it.id}, code=${it.code}, name=${it.name}`
      );

      let text = `'${category}' 분류 품목 (총 ${items.length}개):\n` + lines.join("\n");
      if (items.length > MAX) {
        text += `\n...외 ${items.length - MAX}개 더 있음`;
      }

      return textResult(text);
    }

    if (name === "search_partners") {
      const query = args?.query;
      if (typeof query !== "string" || query.trim() === "") {
        return textResult("오류: 'query'(거래처 이름)는 필수이며 비어 있을 수 없습니다.");
      }

      const data = await callInternalApi(
        `/api/internal/partners?search=${encodeURIComponent(query)}`
      );

      if (data && data.error !== undefined) {
        return textResult(
          `거래처 검색 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const partners = Array.isArray(data) ? data : Array.isArray(data?.partners) ? data.partners : [];

      if (partners.length === 0) {
        return textResult(`거래처 검색 결과 없음 (검색어: "${query}")`);
      }

      const lines = partners.map((p) => `id=${p.id}, name=${p.name}`);
      return textResult(
        `거래처 검색 결과 ${partners.length}건 (검색어: "${query}"):\n` + lines.join("\n")
      );
    }

    if (name === "search_users") {
      const query = args?.query;
      if (typeof query !== "string" || query.trim() === "") {
        return textResult("오류: 'query'(사람 이름)는 필수이며 비어 있을 수 없습니다.");
      }

      const data = await callInternalApi(
        `/api/internal/users?search=${encodeURIComponent(query)}`
      );

      if (data && data.error !== undefined) {
        return textResult(
          `사용자 검색 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const users = Array.isArray(data) ? data : Array.isArray(data?.users) ? data.users : [];

      if (users.length === 0) {
        return textResult(`사용자 검색 결과 없음 (검색어: "${query}")`);
      }

      const lines = users.map((u) => `id=${u.id}, name=${u.name}`);
      return textResult(
        `사용자 검색 결과 ${users.length}건 (검색어: "${query}"):\n` + lines.join("\n")
      );
    }

    if (name === "list_tx_reasons") {
      const data = await callInternalApi("/api/internal/tx-reasons");

      if (data && data.error !== undefined) {
        return textResult(
          `사유 조회 중 오류가 발생했습니다 (error=${data.error}). 상세: ${data.detail}`
        );
      }

      const reasons = Array.isArray(data) ? data : Array.isArray(data?.reasons) ? data.reasons : [];

      if (reasons.length === 0) {
        return textResult("등록된 사유 없음");
      }

      const lines = reasons.map((r) => `id=${r.id}, name=${r.name}`);
      return textResult(
        `출고/불출 사유 목록 (총 ${reasons.length}개):\n` + lines.join("\n")
      );
    }

    if (name === "list_equipment") {
      const data = await callEquipApi("/api/internal/equipment");
      if (data && data.error !== undefined) {
        return textResult(`장비 목록 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const equipments = Array.isArray(data) ? data : [];
      if (equipments.length === 0) return textResult("등록된 장비 없음");
      const lines = equipments.map(
        (eq) => `id=${eq.id}, name=${eq.name}, category=${eq.category ?? "-"}, 벤트대상=${eq.isVentTarget ? "Y" : "N"}, 클리닝대상=${eq.isCleaningTarget ? "Y" : "N"}`
      );
      return textResult(`장비 목록 (총 ${equipments.length}대):\n` + lines.join("\n"));
    }

    if (name === "get_equipment_status") {
      const data = await callEquipApi("/api/internal/equipment-status");
      if (data && data.error !== undefined) {
        return textResult(`장비 현황 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const equipments = Array.isArray(data?.equipments) ? data.equipments : [];
      if (equipments.length === 0) return textResult("장비 현황 데이터 없음");
      const lines = equipments.map((eq) => {
        const parts = [`${eq.name}`];
        if (eq.ventStatusLabel) parts.push(`벤트:${eq.ventStatusLabel}(최근 ${eq.lastVentDate ?? "없음"})`);
        if (eq.cleaningStatusLabel) parts.push(`클리닝:${eq.cleaningStatusLabel}(최근 ${eq.lastCleaningDate ?? "없음"})`);
        if (eq.unresolvedRepairCount > 0) parts.push(`미해결수리 ${eq.unresolvedRepairCount}건`);
        return "- " + parts.join(", ");
      });
      return textResult(
        `장비 점검 현황 (총 ${equipments.length}대, 미해결 수리 ${data.totalUnresolved ?? 0}건, 점검 이슈 ${data.pmIssueCount ?? 0}대):\n` + lines.join("\n")
      );
    }

    if (name === "list_equipment_logs") {
      const params = new URLSearchParams();
      if (typeof args?.equipment === "string" && args.equipment.trim() !== "") params.set("equipment", args.equipment.trim());
      if (typeof args?.eventType === "string" && args.eventType.trim() !== "") params.set("eventType", args.eventType.trim());
      if (typeof args?.status === "string" && args.status.trim() !== "") params.set("status", args.status.trim());
      const qs = params.toString();
      const data = await callEquipApi(`/api/internal/equipment-logs${qs ? "?" + qs : ""}`);
      if (data && data.error !== undefined) {
        return textResult(`장비 이력 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const logs = Array.isArray(data) ? data : [];
      if (logs.length === 0) return textResult("조회된 이력 없음");
      const typeLabel = { repair: "수리", vent: "벤트", cleaning: "클리닝" };
      const lines = logs.map((l) => {
        const date = (l.occurredAt ?? "").slice(0, 10);
        const t = typeLabel[l.eventType] ?? l.eventType;
        const bits = [`[${date}] ${l.equipmentName ?? "-"} ${t} (${l.status})`];
        if (l.operator) bits.push(`작업자:${l.operator}`);
        if (l.symptom) bits.push(`증상:${l.symptom}`);
        if (l.replacedParts) bits.push(`교체:${l.replacedParts}`);
        return "- " + bits.join(", ");
      });
      return textResult(`장비 이력 (총 ${logs.length}건):\n` + lines.join("\n"));
    }

    if (name === "list_employees") {
      const search = typeof args?.search === "string" ? args.search.trim() : "";
      const qs = search ? `?search=${encodeURIComponent(search)}` : "";
      const data = await callHrApi(`/api/internal/employees${qs}`);
      if (data && data.error !== undefined) {
        return textResult(`직원 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const employees = Array.isArray(data) ? data : [];
      if (employees.length === 0) {
        return textResult(search ? `직원 검색 결과 없음 (검색어: "${search}")` : "등록된 직원 없음");
      }
      const lines = employees.map(
        (e) => `id=${e.id}, 사번=${e.employeeNo}, 이름=${e.name}, 부서=${e.departmentName ?? "-"}, 직급=${e.positionName ?? "-"}`
      );
      return textResult(`직원 목록 (총 ${employees.length}명):\n` + lines.join("\n"));
    }

    if (name === "list_attendance_categories") {
      const data = await callHrApi("/api/internal/categories");
      if (data && data.error !== undefined) {
        return textResult(`근태 항목 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const cats = Array.isArray(data) ? data : [];
      if (cats.length === 0) return textResult("등록된 근태 항목 없음");
      const lines = cats.map(
        (c) => `id=${c.id}, code=${c.code}, name=${c.name}, type=${c.type}, 승인필요=${c.requireApproval ? "Y" : "N"}`
      );
      return textResult(`근태 항목 (총 ${cats.length}개):\n` + lines.join("\n"));
    }

    if (name === "list_external_work") {
      const data = await callHrApi("/api/internal/external-work");
      if (data && data.error !== undefined) {
        return textResult(`외근 목록 조회 중 오류 (error=${data.error}). 상세: ${data.detail}`);
      }
      const rows = Array.isArray(data) ? data : [];
      if (rows.length === 0) return textResult("외근 신청 없음");
      // 임시 안전 상한(작은 모델 과부하 방지) — '오늘 외근자' 날짜 필터를 붙이는 후속 작업에서 대체 예정
      const LIMIT = 50;
      const shown = rows.slice(0, LIMIT);
      const lines = shown.map((r) => {
        const period = r.startDate === r.endDate ? r.startDate : `${r.startDate}~${r.endDate}`;
        return `- [${period}] ${r.employeeName ?? "-"} (${r.departmentName ?? "-"}) ${r.status}`;
      });
      const header = rows.length > LIMIT
        ? `외근 신청 (총 ${rows.length}건 중 최근 ${LIMIT}건):`
        : `외근 신청 (총 ${rows.length}건):`;
      return textResult(header + "\n" + lines.join("\n"));
    }

    return textResult(`알 수 없는 도구: ${name}`);
  } catch (err) {
    // 어떤 경우에도 throw 하지 않고 에러 설명을 텍스트로 반환한다.
    return textResult(
      `도구 '${name}' 실행 중 예기치 못한 오류: ${String(err?.message || err)}`
    );
  }
});

// ──────────────────────────────────────────────────────────────
// stdio 연결 (ESM top-level await)
// ──────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[vanam-erp-mcp] MCP 서버가 stdio로 시작되었습니다.");
