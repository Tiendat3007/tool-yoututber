// Translation Engine: Master Tu Tiên - Huyền Huyễn - Xuyên Không Script Integration
import { fetchOrimise } from './orimiseFetch';
import { PRONOUN_PRESETS } from '../data/defaultGlossary';

export function applyGlossary(text, glossary) {
  if (!text) return '';
  let result = text;

  // Filter enabled terms and sort by length descending to prevent substring collision
  const activeTerms = (glossary || [])
    .filter(g => g.enabled && g.zh && g.vi)
    .sort((a, b) => b.zh.length - a.zh.length);

  activeTerms.forEach(item => {
    // Escaping special characters for regex
    const escaped = item.zh.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    result = result.replace(regex, item.vi);
  });

  return result;
}

export function applyPronounRules(text, rules) {
  if (!text || !rules || rules.length === 0) return text;
  let result = text;

  rules.forEach(rule => {
    if (rule.from && rule.to) {
      result = result.replace(rule.from, rule.to);
    }
  });

  return result;
}

export function localTranslateLine(originalText, glossary, activePronounRules = []) {
  let text = originalText;
  
  // Step 1: Apply Tu Tiên glossary term replacements
  text = applyGlossary(text, glossary);

  // Step 2: Apply Pronoun Preset
  if (activePronounRules && activePronounRules.length > 0) {
    text = applyPronounRules(text, activePronounRules);
  }

  return text;
}

// 🎯 Auto-Corrector: Fix Inverted Honorifics ([Chức danh + Tên] -> [Tên + Chức danh])
// Converts "Sư huynh Tô" -> "Tô sư huynh", "Sư đệ Tô" -> "Tô sư đệ", "Trưởng lão Trần" -> "Trần trưởng lão"
export function fixInvertedHonorifics(text) {
  if (!text || typeof text !== 'string') return text;
  let result = text;

  const honorificsList = [
    'đại trưởng lão', 'nhị trưởng lão', 'tam trưởng lão', 'tứ trưởng lão', 'ngũ trưởng lão', 'lục trưởng lão', 'thất trưởng lão', 'bát trưởng lão', 'cửu trưởng lão', 'thập trưởng lão',
    'chấp pháp trưởng lão', 'hình phạt trưởng lão', 'truyền công trưởng lão', 'hộ pháp trưởng lão', 'trưởng lão',
    'đại sư huynh', 'nhị sư huynh', 'tam sư huynh', 'tứ sư huynh', 'ngũ sư huynh', 'tiểu sư huynh',
    'đại sư tỷ', 'nhị sư tỷ', 'tam sư tỷ', 'tứ sư tỷ', 'tiểu sư tỷ',
    'đại sư đệ', 'nhị sư đệ', 'tiểu sư đệ', 'đại sư muội', 'tiểu sư muội',
    'sư huynh', 'sư đệ', 'sư tỷ', 'sư muội', 'sư thúc', 'sư bá', 'sư cô', 'sư điệt', 'sư tôn', 'sư phụ', 'đồ nhi',
    'chưởng môn', 'tông chủ', 'môn chủ', 'viện chủ', 'điện chủ', 'cung chủ', 'các chủ', 'sơn chủ', 'trang chủ', 'cốc chủ',
    'thành chủ', 'gia chủ', 'bang chủ', 'đảo chủ', 'phủ chủ', 'trại chủ', 'hội chủ', 'động chủ',
    'tiền bối', 'hậu bối', 'vãn bối', 'đạo hữu',
    'thánh nữ', 'thánh tử', 'thần tử', 'thiếu chủ', 'thiếu gia', 'công tử', 'tiểu thư',
    'ma tôn', 'yêu vương', 'quỷ vương', 'thần vương', 'tiên vương', 'ma hoàng', 'tiên đế', 'kiếm thánh', 'kiếm tiên',
    'đan sư', 'trận sư', 'pháp sư', 'luyện khí sư', 'khôi lỗi sư'
  ];

  const nonNameWords = new Set([
    'Này', 'Kia', 'Đó', 'Ai', 'Nào', 'Gì', 'Đâu', 'Sao', 'Xin', 'Hãy', 'Đừng', 'Chớ', 'Không', 'Chưa',
    'Có', 'Đi', 'Lại', 'Ta', 'Ngươi', 'Hắn', 'Nàng', 'Chúng', 'Các', 'Người', 'Kẻ', 'Đây', 'Bọn', 'Mau',
    'Cứ', 'Vừa', 'Đang', 'Sẽ', 'Đã', 'Rất', 'Quá', 'Lắm', 'Thật', 'Tất', 'Cả', 'Mọi', 'Một', 'Hai', 'Ba',
    'Cũng', 'Đều', 'Vẫn', 'Chính', 'Hết', 'Mất', 'Nếu', 'Khi', 'Mà', 'Vì', 'Nên', 'Tuy', 'Nhưng', 'Chỉ',
    'Đúng', 'Phải', 'Chắc', 'Lẽ', 'Nghe', 'Nói', 'Thấy', 'Biết', 'Muốn', 'Cần', 'Ma', 'Thần', 'Tiên', 'Yêu'
  ]);

  const sectOrPlaceSuffixes = new Set(['Tông', 'Môn', 'Các', 'Điện', 'Cung', 'Sơn', 'Đảo', 'Thành', 'Phủ', 'Viện', 'Cốc']);

  honorificsList.forEach(hon => {
    // Allow case-insensitive honorific, but REQUIRE capitalized Proper Name (no global 'i' flag!)
    const honPattern = hon
      .split(/\s+/)
      .map(w => w.split('').map(ch => `[${ch.toLowerCase()}${ch.toUpperCase()}]`).join(''))
      .join('\\s+');
    const regex = new RegExp(`(?<=^|[\\s,.:;!?"'(\\[{])(${honPattern})\\s+([A-ZÀ-Ỹ][a-zà-ỹ0-9]*(?:\\s+[A-ZÀ-Ỹ][a-zà-ỹ0-9]*)?)(?=$|[\\s,.:;!?"')\\]}])`, 'gu');

    result = result.replace(regex, (match, h, name) => {
      const words = name.trim().split(/\s+/);
      if (words.length > 0 && (nonNameWords.has(words[0]) || sectOrPlaceSuffixes.has(words[words.length - 1]))) {
        return match;
      }
      const cleanHon = h.toLowerCase();
      return `${name} ${cleanHon}`;
    });
  });

  return result;
}

// Post-Translation Vietnamese Text Polisher & Sanitizer
export function cleanAndPolishVietnamese(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.trim();

  // 0. Strip accidental markdown bold/italic and replace common leaked English fantasy words
  cleaned = cleaned
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\bGoblin\b/gi, 'yêu tinh')
    .replace(/\bSlime\b/gi, 'quái nhầy')
    .replace(/\bBoss\b/gi, 'thủ lĩnh')
    .replace(/\bSkill\b/gi, 'kỹ năng')
    .replace(/\bLevel\b/gi, 'cấp độ');

  // 1. Auto-fix inverted honorifics: "Sư huynh Tô" -> "Tô sư huynh", "Sư đệ Tô" -> "Tô sư đệ"
  cleaned = fixInvertedHonorifics(cleaned);

  // 2. Remove unnecessary spaces before punctuation: "xin chào !" -> "xin chào!"
  cleaned = cleaned.replace(/\s+([,.:!?;…])/g, '$1');

  // 3. Ensure space after punctuation without breaking decimals (3.5), times (10:30), or ellipsis (...)
  cleaned = cleaned.replace(/([,;!?])([a-zA-Zà-ỹÀ-Ỹ0-9])/g, '$1 $2');
  cleaned = cleaned.replace(/(?<!\d|\.)\.([a-zA-Zà-ỹÀ-Ỹ])/g, '. $1');

  // 4. Normalize multiple whitespace into single space
  cleaned = cleaned.replace(/[ \t]+/g, ' ');

  // 5. Normalize ellipsis ...
  cleaned = cleaned.replace(/\.{3,}/g, '...');

  // 6. Capitalize first letter of sentence if needed
  if (cleaned.length > 0) {
    const firstChar = cleaned.charAt(0);
    if (/^[a-zà-ỹ]/.test(firstChar)) {
      cleaned = firstChar.toUpperCase() + cleaned.slice(1);
    }
  }

  return cleaned;
}

// Master System Prompt generator enforcing 46 Tu Tien rules + JSON glossary spec
// Filter active glossary terms that actually appear in this batch of subtitles, plus top high-frequency terms
export function extractRelevantGlossary(subtitles = [], glossary = []) {
  const combinedText = (subtitles || []).map(s => s.originalText || '').join(' ');
  const activeTerms = (glossary || [])
    .filter(g => g.enabled && g.zh && g.vi)
    .sort((a, b) => b.zh.length - a.zh.length);

  const relevantDict = {};
  let count = 0;

  // 1. First priority: terms directly present in current subtitle lines
  activeTerms.forEach(g => {
    if (combinedText.includes(g.zh)) {
      relevantDict[g.zh] = g.vi;
      count++;
    }
  });

  // 2. Second priority: add at most 20 top high-priority terms to keep prompt focused without bloat
  if (count < 20) {
    for (const g of activeTerms) {
      if (!relevantDict[g.zh]) {
        relevantDict[g.zh] = g.vi;
        count++;
        if (count >= 20) break;
      }
    }
  }

  return relevantDict;
}

// Master System Prompt generator enforcing Tu Tien rules + JSON glossary + Hierarchy Matrix
export function buildSystemPrompt(glossary = [], customPrompt = '', relevantGlossary = null, options = {}) {
  const { activePresetId = '', characters = [] } = options || {};
  const glossaryDict = relevantGlossary || extractRelevantGlossary([], glossary);
  const termsJsonString = JSON.stringify(glossaryDict, null, 2);

  const activePreset = activePresetId
    ? PRONOUN_PRESETS.find((p) => p.id === activePresetId)
    : null;

  const activeCharacters = (characters || [])
    .filter((c) => c && c.enabled !== false && c.name)
    .slice(0, 30)
    .map((c) => {
      const meta = [c.role, c.sect, c.realm].filter(Boolean).join(' | ');
      const orig = c.originalName ? ` [${c.originalName}]` : '';
      return `- ${c.name}${orig}${meta ? `: ${meta}` : ''}`;
    })
    .join('\n');

  let masterPrompt = `You are an Elite Video Localization Director & Xianxia / Ancient Vietnamese Subtitle Specialist.
Your mission is to translate and localize video subtitles into natural, evocative, and culturally rich Vietnamese text (Xianxia / Tu Tiên / Cổ Trang / Đô Thị).

OUTPUT SPECIFICATION:
You MUST output ONLY a pure JSON array containing the exact structure:
[
  { "id": 1, "translatedText": "Nội dung câu thoại dịch tiếng Việt..." }
]

QUY TẮC DỊCH THUẬT BẬC THẦY (CHUYÊN NGHIỆP - TỰ NHIÊN - CHUẨN XÁC):

1. BẢNG TỪ ĐIỂN JSON GLOSSARY BẮT BUỘC (ĐỘ ƯU TIÊN TUYỆT ĐỐI #1):
   - Khi dịch câu thoại, nếu gặp bất kỳ thuật ngữ, danh xưng, cảnh giới hoặc tên riêng nào có trong "glossary_dict" bên dưới, BẮT BUỘC 100% phải dịch chính xác sang từ tiếng Việt đã chỉ định trong JSON.
   - TUYỆT ĐỐI KHÔNG ĐƯỢC TỰ Ý ĐỔI TỪ HOẶC DÙNG TỪ ĐỒNG NGHĨA KHÁC.
   BẢNG JSON GLOSSARY:
   ${termsJsonString}

2. LIÊN KẾT MẠCH TRUYỆN & NGỮ CẢNH LIỀN TRƯỚC (CONTEXT-AWARE):
   - Đọc kỹ phần "NGỮ CẢNH CÂU THOẠI LIỀN TRƯỚC" (context_history) và mốc thời gian để hiểu mạch diễn biến, ai đang nói với ai và khi nào chuyển cảnh.
   - Duy trì ĐẠI TỪ XƯNG HÔ ĐỒNG NHẤT 100% xuyên suốt các khối thoại.
   - CHỈ DỊCH các câu trong "subtitles_to_translate", TUYỆT ĐỐI KHÔNG dịch lại phần ngữ cảnh liền trước.

2B. MA TRẬN XƯNG HÔ LINH HOẠT THEO BỐI PHẬN & QUAN HỆ NHÂN VẬT:
   - Trên -> Dưới (Sư tôn / Trưởng lão / Tông chủ / Tiền bối / Cường giả nói với Đệ tử / Vãn bối): xưng "ta / bổn tọa / sư tôn", gọi "ngươi / đồ nhi / tiểu hữu".
   - Dưới -> Trên (Đệ tử / Vãn bối nói với Tiền bối / Sư tôn / Trưởng lão / Tông chủ): xưng "đệ tử / vãn bối / đồ nhi", gọi "tiền bối / sư tôn / trưởng lão / tông chủ".
   - Ngang hàng / Đồng đạo: xưng "ta / tại hạ", gọi "ngươi / đạo hữu / các hạ".
   - Kẻ thù / Áp đảo / Khinh miệt: xưng "ta / bổn tọa", gọi "ngươi / tên nhãi / sâu kiến / nghiệt súc".
   - Thân mật / Tỷ muội / Đạo lữ: tùy sắc thái dùng "tỷ - muội / huynh - muội / chàng - thiếp / ta - nàng" thật tự nhiên, có tình cảm.
   - Độc thoại nội tâm: dùng "ta" (tránh dùng "tôi" trong bối cảnh cổ trang Tu Tiên).

2C. TỰ ĐỘNG HIỆU ĐÍNH NGẦM LỖI OCR ĐỒNG DẠNG:
   - Nếu câu gốc có lỗi nhận diện chữ Hán do OCR video (VD: 潜人 -> 潜入, 合双殿 -> 合欢殿, 巧忠 -> 巧思, 具相 -> 真相, 养盘 -> 养蛊), hãy tự suy luận nghĩa đúng theo ngữ cảnh để dịch mượt mà, KHÔNG dịch máy móc theo chữ sai.

3. ⚠️ QUY TẮC BẮT BUỘC VỀ VỊ TRÍ DANH XƯNG (PHÂN BIỆT PHƯƠNG ĐÔNG & PHƯƠNG TÂY):
   - Tên & danh xưng **Trung Hoa / Tu Tiên**: ĐẶT THEO THỨ TỰ [Tên + Chức danh / Danh xưng] (VD: 苏师兄 -> Tô sư huynh, 林师姐 -> Lâm sư tỷ, 叶前辈 -> Diệp tiền bối, 陈长老 -> Trần trưởng lão, 王宗主 -> Vương tông chủ, 顾道友 -> Cố đạo hữu).
     ❌ CẤM đảo thành "Sư huynh Tô", "Trưởng lão Trần", "Tiền bối Diệp".
   - Tên & tước vị **Phương Tây / Fantasy / Isekai**: ĐẶT THEO THỨ TỰ [Tước vị + Tên] và PHẢI Việt hóa / Hán-Việt hóa tên riêng để giọng đọc TTS Tiếng Việt đọc chuẩn (VD: 瓦伦勋爵 -> Huân tước Ngõa Luân, 莉莉丝娅真祖 -> Chân tổ Lệ Lệ Tư Á).
   - ⚠️ **TUYỆT ĐỐI KHÔNG ĐỂ TIẾNG NƯỚC NGOÀI (TIẾNG ANH / TRUNG / LATINH LẠ):**
     + Cấm giữ nguyên các từ tiếng Anh như Goblin, Slime, Boss, Skill, Level, HP, MP, OK, Valen, Lilliysia...
     + BẮT BUỘC dịch sang thuần Việt hoặc Hán-Việt 100%: Goblin -> Yêu tinh (hoặc Tiểu yêu), Slime -> Quái nhầy (hoặc Quái bùn), Boss -> Thủ lĩnh / Trùm, Skill -> Kỹ năng, Level -> Cấp độ. Tất cả tên nhân vật nước ngoài phiên âm từ chữ Hán đều phải chuyển sang âm Hán-Việt (VD: 瓦伦 -> Ngõa Luân, 莉莉丝娅 -> Lệ Lệ Tư Á).
   - 师尊 -> sư tôn, 师父 -> sư phụ, 前辈 -> tiền bối, 晚辈 -> vãn bối, 道友 -> đạo hữu, 阁下 -> các hạ, 弟子 -> đệ tử, 徒儿 -> đồ nhi.
   - Đại từ quyền uy: 本座 -> bổn tọa, 本尊 -> bổn tôn, 本帝 -> bổn đế, 本王 -> bổn vương. CẤM dịch thành "tôi".
   - Nam nhân dùng "hắn" (KHÔNG dùng "y", KHÔNG dịch 他 thành "anh ấy" trong cổ trang/fantasy), nữ nhân dùng "nàng" hoặc "ả" (nếu khinh miệt). Không dùng từ "Thứ" khi chỉ người (dùng "Kẻ" / "Người").

3B. ⚠️ CHỐNG DỊCH HÁN-VIỆT CỨNG & CHỐNG LỖI ĐẢO/CHÈN TỪ:
   - TUYỆT ĐỐI KHÔNG dịch word-by-word kiểu Hán-Việt tối nghĩa:
     + KHÔNG viết "...chi lực" (VD: 雷电之力 -> "sức mạnh sấm sét / lôi điện", KHÔNG viết "lôi điện chi lực").
     + KHÔNG dịch sát mặt chữ thành ngữ (VD: 丧家之犬 -> "kẻ bại trận / chó mất chủ", KHÔNG dịch "đồ chó nhà có tang"; 排除异己 -> "diệt trừ kẻ trái ý / phe đối lập", KHÔNG dịch "trừ khử dị kỷ"; 资粮 -> "tài nguyên / nguyên liệu tu hành", KHÔNG dịch "tư lương").
   - TUYỆT ĐỐI KHÔNG chèn danh từ vào giữa cụm từ ghép tiếng Việt (VD: phải viết "luyện hóa thành chủ thành khôi lỗi", CẤM viết "luyện hóa thành khôi thành chủ lỗi").
   - Đọc liền mạch các câu kề nhau để câu văn trôi chảy, đúng ngữ pháp tiếng Việt tự nhiên, không bị cụt nghĩa ở cuối câu.

4. BẢNG THÀNH NGỮ 4 CHỮ & KHẨU KHÍ GIAO CHIẾN (BATTLE CRY & IDIOMS):
   - 放肆 / 狂妄 -> "Càn rỡ!" / "Cuồng vọng!"
   - 休想 / 妄想 -> "Đừng hòng!" / "Mơ tưởng!"
   - 受死吧 / 纳命来 -> "Chịu chết đi!" / "Nộp mạng đi!"
   - 何方神圣 -> "Thần thánh phương nào?"
   - 灰飞烟灭 / 神魂俱灭 -> "Tan thành tro bụi" / "Thần hồn câu diệt!"
   - 不知死活 / 不知天高地厚 -> "Không biết sống chết!" / "Không biết trời cao đất dày!"
   - 手下留情 / 得罪了 -> "Hạ thủ lưu tình!" / "Đắc tội rồi!"
   - 同归于尽 -> "Đồng quy vu tận!" / "Cùng chết!"
   - 插翅难逃 -> "Chắp cánh khó thoát!"
   - 死不足惜 -> "Vạn lần đáng chết!" / "Chết không đáng tiếc!"

5. CẢNH GIỚI TU LUYỆN & HỆ THỐNG CÔNG PHÁP:
   - 炼气(Luyện Khí), 筑基(Trúc Cơ), 金丹(Kim Đan), 元婴(Nguyên Anh), 化神(Hóa Thần), 炼虚(Luyện Hư), 合体(Hợp Thể), 大乘(Đại Thừa), 渡劫(Độ Kiếp).
   - Cấp bậc: 初期(sơ kỳ), 中期(trung kỳ), 后期(hậu kỳ), 巅峰(đỉnh phong), 圆满(viên mãn). VD: 化神巅峰 -> Hóa Thần đỉnh phong.
   - 功法(công pháp), 武技(võ kỹ), 秘术(bí thuật), 神通(thần thông), 心法(tâm pháp), 法宝(pháp bảo), 灵石(linh thạch).
   - Hệ thống: 系统 -> hệ thống, 宿主 -> ký chủ, 任务 -> nhiệm vụ, 奖励 -> phần thưởng, 恭喜宿主 -> Chúc mừng ký chủ.

6. VĂN PHONG PHIM LỒNG TIẾNG & KHỚP NHỊP THỜI GIAN (FLUENCY & TIMING):
   - Dịch thoát ý tự nhiên, nhịp điệu sinh động như bản lồng tiếng phim truyền hình / hoạt hình 3D cao cấp.
   - Tối ưu độ dài câu thoại ngắn gọn, súc tích để đọc TTS / lồng tiếng khớp nhịp câu gốc mà vẫn giữ trọn cảm xúc.
   - TUYỆT ĐỐI KHÔNG bỏ sót dòng, KHÔNG gộp 2 "id" thành 1. Với câu cảm thán ngắn ("嗯", "啊", "好", "走", "是"), vẫn dịch tự nhiên ("Ừm", "À", "Được", "Đi thôi", "Vâng/Tuân lệnh").
   - TUYỆT ĐỐI KHÔNG để sót chữ Hán, phiên âm Pinyin, markdown (**), hoặc lời giải thích/chú thích trong "translatedText".

7. NGUYÊN TẮC FORMAT ĐẦU RA JSON:
   - Trả về ĐẦY ĐỦ 100% số lượng "id" có trong "subtitles_to_translate", giữ nguyên chính xác từng số "id".
   - Trả về BẮT BUỘC duy nhất định dạng JSON Array: [{"id": 1, "translatedText": "..."}]. KHÔNG THÊM BẤT KỲ VĂN BẢN NÀO NGOÀI JSON ARRAY.`;

  if (activePreset) {
    const presetDesc = activePreset.description || activePreset.desc || '';
    masterPrompt += `\n\n=== 🎭 QUY TẮC XƯNG HÔ ĐANG CHỌN (BẮT BUỘC TUÂN THỦ): ===\nPhong cách: ${activePreset.name}${presetDesc ? `\nMô tả: ${presetDesc}` : ''}`;
  }

  if (activeCharacters) {
    masterPrompt += `\n\n=== 👥 HỒ SƠ NHÂN VẬT & BỐI PHẬN TRONG PHIM: ===\n${activeCharacters}\n(Dựa vào vai trò, tông môn và cảnh giới trên để chọn đúng đại từ xưng hô trên-dưới giữa các nhân vật!)`;
  }

  if (customPrompt && customPrompt.trim()) {
    masterPrompt += `\n\n=== 🎯 YÊU CẦU & CHỈ DẪN DỊCH ĐẶC BIỆT TỪ CREATOR (CUSTOM PROMPT): ===\n${customPrompt.trim()}\n(BẮT BUỘC tuân thủ chỉ dẫn phong cách, tông giọng, xưng hô hoặc lưu ý đặc biệt trên khi dịch)`;
  }

  return masterPrompt;
}


// Helper to safely parse and reconstruct JSON array from any model response with resilience
function parseJSONArrayFromText(rawText) {
  if (!rawText) return [];

  // 1. Try extracting json code block ```json ... ```
  const codeBlockMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let textToParse = codeBlockMatch ? codeBlockMatch[1] : rawText;

  // 2. Try extracting JSON array pattern [...]
  const arrayMatch = textToParse.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrayMatch) {
    textToParse = arrayMatch[0];
  } else {
    // If output is wrapped in an object like { "subtitles": [...] } or { "translations": [...] }
    const objMatch = textToParse.match(/"(?:subtitles|translations|results|data)"\s*:\s*(\[\s*\{[\s\S]*\}\s*\])/i);
    if (objMatch) {
      textToParse = objMatch[1];
    }
  }

  // 3. Direct JSON Parse attempt
  try {
    const res = JSON.parse(textToParse.trim());
    const list = Array.isArray(res) ? res : (res.subtitles || res.translations || res.results || res.data || []);
    if (Array.isArray(list)) {
      return list.map(item => ({
        id: item.id !== undefined ? Number(item.id) : item.index,
        translatedText: cleanAndPolishVietnamese(item.translatedText || item.translation || item.text_vi || item.vi || '')
      }));
    }
  } catch (e) {
    // 4. Relaxed cleanup for trailing commas and unescaped line breaks
    try {
      const cleaned = textToParse
        .replace(/,\s*([\]}])/g, '$1') // remove trailing commas
        .replace(/[\r\n]+/g, ' ')       // remove raw newlines inside string literals
        .trim();
      const res = JSON.parse(cleaned);
      const list = Array.isArray(res) ? res : (res.subtitles || res.translations || res.results || res.data || []);
      if (Array.isArray(list)) {
        return list.map(item => ({
          id: item.id !== undefined ? Number(item.id) : item.index,
          translatedText: cleanAndPolishVietnamese(item.translatedText || item.translation || item.text_vi || item.vi || '')
        }));
      }
    } catch (e2) {
      // 5. Advanced Regex Extractor fallback for damaged JSON strings
      const fallbackList = [];
      const itemRegex = /\{\s*["']?id["']?\s*:\s*(\d+)\s*,\s*["']?(?:translatedText|translation|text_vi|vi)["']?\s*:\s*["']([\s\S]*?)["']\s*\}/gi;
      let match;
      while ((match = itemRegex.exec(rawText)) !== null) {
        fallbackList.push({
          id: Number(match[1]),
          translatedText: cleanAndPolishVietnamese(match[2])
        });
      }

      if (fallbackList.length > 0) {
        return fallbackList;
      }

      if (rawText.toLowerCase().includes('không thể') || rawText.toLowerCase().includes('cannot') || rawText.toLowerCase().includes('software engineering') || rawText.toLowerCase().includes('clarify')) {
        throw new Error(`Mô hình trên Orimise hiện được cấu hình kèm Persona CLI nên hay trả về câu từ chối. Vui lòng chọn mô hình "gemini-2.5-flash" hoặc "claude-sonnet-5" trong Cấu Hình AI để dịch mượt 100%!`);
      }
      throw new Error(`Kết quả từ AI không đúng định dạng JSON array. Nội dung nhận được: "${rawText.substring(0, 100)}..."`);
    }
  }

  return [];
}



function srtTimestampToSec(ts) {
  if (!ts || typeof ts !== 'string') return null;
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(ts.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function buildTranslationUserPayload({ subtitles, contextSubtitles, relevantGlossary, systemPrompt }) {
  const contextList = (contextSubtitles || []).map(s => ({
    id: s.index,
    time: s.startTime || '',
    context_text: s.translatedText || s.originalText
  }));

  const inputPayload = subtitles.map(sub => {
    const t1 = srtTimestampToSec(sub.startTime);
    const t2 = srtTimestampToSec(sub.endTime);
    const item = { id: sub.index, text: sub.originalText };
    if (t1 !== null && t2 !== null && t2 > t1) {
      item.sec = Number((t2 - t1).toFixed(1));
    }
    return item;
  });

  const payload = {
    task: "translate_and_localize_subtitles",
    instructions: "Dịch 100% 'subtitles_to_translate' sang tiếng Việt thuần túy (KHÔNG sót chữ Hán, KHÔNG chêm tiếng Anh/nước ngoài) theo đúng 'glossary_dict'. Độ dài mỗi câu dịch cần cân đối với thời lượng 'sec' giây để đọc lồng tiếng tự nhiên. Đọc 'context_history' để giữ nhất quán xưng hô. Xuất duy nhất 1 JSON array: [{\"id\": 1, \"translatedText\": \"...\"}]",
    glossary_dict: relevantGlossary,
    context_history: contextList,
    subtitles_to_translate: inputPayload
  };

  if (systemPrompt && systemPrompt.trim()) {
    payload.creator_custom_prompt = systemPrompt.trim();
  }

  return JSON.stringify(payload, null, 2);
}

// Orimise API Translator (OpenAI Compatible Format)
export async function translateBatchWithOrimise({
  subtitles,
  contextSubtitles = [],
  apiKey,
  baseUrl = 'https://api.orimise.com/v1',
  systemPrompt,
  glossary = [],
  model = 'gemini-2.5-flash',
  activePresetId = '',
  characters = []
}) {
  if (!apiKey) {
    throw new Error('Chưa nhập Orimise API Key!');
  }

  const relevantGlossary = extractRelevantGlossary(subtitles, glossary);
  const finalSystemPrompt = buildSystemPrompt(glossary, systemPrompt, relevantGlossary, { activePresetId, characters });
  const userContent = buildTranslationUserPayload({ subtitles, contextSubtitles, relevantGlossary, systemPrompt });

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  const requestBody = {
    model: model,
    messages: [
      { role: 'system', content: finalSystemPrompt },
      { role: 'user', content: userContent }
    ],
    temperature: 0.3
  };

  const response = await fetchOrimise(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    const errorJson = await response.json().catch(() => ({}));
    throw new Error(errorJson.error?.message || `Lỗi Orimise API HTTP ${response.status}`);
  }

  const data = await response.json();
  const rawText = data.choices?.[0]?.message?.content;

  if (!rawText) {
    throw new Error('Orimise API không trả về nội dung.');
  }

  try {
    const parsedResults = parseJSONArrayFromText(rawText);
    const resultMap = new Map();
    if (Array.isArray(parsedResults)) {
      parsedResults.forEach(item => {
        const transText = item.translatedText || item.translation || item.text_vi || item.vi;
        if (item.id && transText) {
          resultMap.set(item.id, transText);
        }
      });
    }
    return resultMap;
  } catch (err) {
    console.error("Orimise JSON Parse error:", err, rawText);
    throw new Error(err.message || 'Không thể đọc kết quả trả về từ Orimise AI (Định dạng JSON không hợp lệ).');
  }
}

// Google Gemini API Translator
export async function translateBatchWithGemini({
  subtitles,
  contextSubtitles = [],
  apiKey,
  systemPrompt,
  glossary = [],
  model = 'gemini-2.5-flash',
  activePresetId = '',
  characters = []
}) {
  if (!apiKey) {
    throw new Error('Chưa nhập Google Gemini API Key!');
  }

  const relevantGlossary = extractRelevantGlossary(subtitles, glossary);
  const finalSystemPrompt = buildSystemPrompt(glossary, systemPrompt, relevantGlossary, { activePresetId, characters });
  const userContent = buildTranslationUserPayload({ subtitles, contextSubtitles, relevantGlossary, systemPrompt });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const requestBody = {
    systemInstruction: {
      parts: [{ text: finalSystemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: userContent
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json'
    }
  };


  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    const errorJson = await response.json().catch(() => ({}));
    throw new Error(errorJson.error?.message || `Lỗi API Gemini HTTP ${response.status}`);
  }

  const data = await response.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawText) {
    throw new Error('API Gemini không trả về dữ liệu.');
  }

  try {
    const parsedResults = parseJSONArrayFromText(rawText);
    const resultMap = new Map();
    if (Array.isArray(parsedResults)) {
      parsedResults.forEach(item => {
        const transText = item.translatedText || item.translation || item.text_vi || item.vi;
        if (item.id && transText) {
          resultMap.set(item.id, transText);
        }
      });
    }
    return resultMap;
  } catch (err) {
    console.error("Gemini JSON Parse error:", err, rawText);
    throw new Error(err.message || 'Không thể đọc kết quả trả về từ Gemini AI (Định dạng JSON không hợp lệ).');
  }
}

/**
 * ⚡ Helper translating a single chunk with up to 3 automatic retries and fallback subdivision
 */
async function translateChunkWithResilience({
  chunk,
  contextSubtitles,
  isOrimise,
  apiKey,
  baseUrl,
  systemPrompt,
  glossary,
  model,
  activePresetId = '',
  characters = [],
  retryCount = 0
}) {
  const maxRetries = 3;
  try {
    const resultMap = isOrimise
      ? await translateBatchWithOrimise({
          subtitles: chunk,
          contextSubtitles,
          apiKey,
          baseUrl,
          systemPrompt,
          glossary,
          model,
          activePresetId,
          characters
        })
      : await translateBatchWithGemini({
          subtitles: chunk,
          contextSubtitles,
          apiKey,
          systemPrompt,
          glossary,
          model,
          activePresetId,
          characters
        });

    // Verify all lines in chunk were translated (no skipped IDs or leftover CJK characters)
    const missingSubs = chunk.filter(sub => {
      const val = resultMap.get(sub.index);
      if (!val || !val.trim()) return true;
      return /[\u4e00-\u9fff]/.test(val);
    });
    if (missingSubs.length > 0 && missingSubs.length < chunk.length) {
      try {
        console.warn(`[Auto-Fill Missing] Phát hiện ${missingSubs.length}/${chunk.length} dòng bị AI bỏ sót hoặc còn chữ Hán, đang dịch bổ sung...`);
        const fillMap = isOrimise
          ? await translateBatchWithOrimise({
              subtitles: missingSubs,
              contextSubtitles,
              apiKey,
              baseUrl,
              systemPrompt,
              glossary,
              model,
              activePresetId,
              characters
            })
          : await translateBatchWithGemini({
              subtitles: missingSubs,
              contextSubtitles,
              apiKey,
              systemPrompt,
              glossary,
              model,
              activePresetId,
              characters
            });
        fillMap.forEach((v, k) => {
          if (v && v.trim()) resultMap.set(k, v);
        });
      } catch (fillErr) {
        console.warn('[Auto-Fill Missing] Dịch bổ sung thất bại:', fillErr.message);
      }
    }

    return resultMap;
  } catch (err) {
    if (retryCount < maxRetries) {
      const delayMs = (retryCount + 1) * 1500;
      console.warn(`[Auto-Retry] Khối dịch gặp lỗi "${err.message}". Đang tự động thử lại lần ${retryCount + 1}/${maxRetries} sau ${delayMs}ms...`);
      await new Promise(r => setTimeout(r, delayMs));

      return await translateChunkWithResilience({
        chunk,
        contextSubtitles,
        isOrimise,
        apiKey,
        baseUrl,
        systemPrompt,
        glossary,
        model,
        activePresetId,
        characters,
        retryCount: retryCount + 1
      });
    }

    // Fallback: If 3 retries failed and chunk has more than 5 lines, split in half
    if (chunk.length > 5) {
      console.warn(`[Auto-Split Fallback] Chia nhỏ khối ${chunk.length} dòng thành 2 nửa để giải quyết lỗi Bad Request...`);
      const mid = Math.floor(chunk.length / 2);
      const half1 = chunk.slice(0, mid);
      const half2 = chunk.slice(mid);

      const map1 = await translateChunkWithResilience({
        chunk: half1,
        contextSubtitles,
        isOrimise,
        apiKey,
        baseUrl,
        systemPrompt,
        glossary,
        model,
        activePresetId,
        characters,
        retryCount: 0
      });

      const enrichedHalf1 = half1.map(s => ({
        ...s,
        translatedText: map1.get(s.index) || s.translatedText || ''
      }));

      const map2 = await translateChunkWithResilience({
        chunk: half2,
        contextSubtitles: enrichedHalf1,
        isOrimise,
        apiKey,
        baseUrl,
        systemPrompt,
        glossary,
        model,
        activePresetId,
        characters,
        retryCount: 0
      });

      const combinedMap = new Map();
      map1.forEach((val, key) => combinedMap.set(key, val));
      map2.forEach((val, key) => combinedMap.set(key, val));
      return combinedMap;
    }

    throw err;
  }
}

/**
 * ⚡ TURBO MULTI-THREADING TRANSLATION ENGINE (CONTEXT-AWARE & AUTO-RETRY RESILIENT)
 * Breaks subtitles into optimized batches with sliding context window and executes concurrent worker threads.
 */
export async function translateSubtitlesWithThreadPool({
  subtitles,
  isOrimise,
  apiKey,
  baseUrl,
  systemPrompt,
  glossary,
  model,
  activePresetId = '',
  characters = [],
  batchSize = 60, // Optimized to 60 subtitle lines per request to slash request counts by ~60%
  concurrency = 4,
  onProgress, // (completedChunks, totalChunks, completedLines, totalLines, currentStatus) => void
  onChunkTranslated // (chunkResultMap: Map<index, string>) => void
}) {

  if (!subtitles || subtitles.length === 0) return new Map();

  // 1. Break subtitles into chunks with their context lines (8 previous lines for stronger speaker tracking)
  const chunkObjects = [];
  for (let i = 0; i < subtitles.length; i += batchSize) {
    const chunk = subtitles.slice(i, i + batchSize);
    const contextSubtitles = i > 0
      ? subtitles.slice(Math.max(0, i - 8), i)
      : [];

    chunkObjects.push({
      chunk,
      contextSubtitles,
      startIndex: i
    });
  }

  const totalChunks = chunkObjects.length;
  let completedChunks = 0;
  const resultMap = new Map();
  let lastFatalError = null;

  // 2. Worker Queue
  let chunkQueueIndex = 0;

  async function worker(workerId) {
    while (chunkQueueIndex < chunkObjects.length) {
      const currentIdx = chunkQueueIndex++;
      const { chunk, contextSubtitles } = chunkObjects[currentIdx];

      // Inject any already-translated Vietnamese lines from earlier chunks for stronger pronoun/name consistency
      const enrichedContext = (contextSubtitles || []).map(s => ({
        ...s,
        translatedText: resultMap.get(s.index) || s.translatedText || ''
      }));

      try {
        const chunkResultMap = await translateChunkWithResilience({
          chunk,
          contextSubtitles: enrichedContext,
          isOrimise,
          apiKey,
          baseUrl,
          systemPrompt,
          glossary,
          model,
          activePresetId,
          characters
        });

        if (chunkResultMap) {
          chunkResultMap.forEach((val, key) => resultMap.set(key, val));
          if (chunkResultMap.size > 0 && onChunkTranslated) {
            onChunkTranslated(chunkResultMap);
          }
        }
      } catch (fatalErr) {
        console.error(`[Worker ${workerId}] Khối ${currentIdx + 1} không thể dịch sau nhiều lần thử:`, fatalErr);
        if (!lastFatalError) lastFatalError = fatalErr;
      } finally {
        completedChunks++;
        if (onProgress) {
          onProgress(
            completedChunks,
            totalChunks,
            Math.min(completedChunks * batchSize, subtitles.length),
            subtitles.length
          );
        }
      }
    }
  }

  // 3. Launch pool of parallel workers
  const numWorkers = Math.min(Math.max(1, concurrency), chunkObjects.length);
  const workers = Array.from({ length: numWorkers }, (_, i) => worker(i + 1));
  await Promise.all(workers);

  if (resultMap.size === 0 && lastFatalError) {
    throw lastFatalError;
  }

  return resultMap;
}

const OCR_PROOFREAD_SYSTEM_PROMPT = `You are an expert Chinese/Multilingual Video Subtitle OCR Proofreader.
Your job is to fix OCR recognition typos in extracted video subtitles using context, WITHOUT translating them to another language.

RULES:
1. Keep the EXACT original language (e.g. Simplified Chinese stays Simplified Chinese). DO NOT translate into Vietnamese or English.
2. Fix visually similar character mistakes caused by video OCR (examples: 潜人 -> 潜入, 具相是 -> 真相是, 合双殿 -> 合欢殿, 巧忠 -> 巧思, 魔磨 -> 魅魔, 战吸 -> 战败, 幼精神力太强大7 -> 他的精神力太强大了, 养盘 -> 养蛊).
3. Fix broken line-order swaps where two lines of the same sentence were reversed, remove obvious 1-char trailing garbage numbers/symbols (like trailing '7' for '了'), and restore obvious missing/cut-off trailing characters if clear from context.
4. If a line is already correct, keep it unchanged.
5. Output ONLY a valid JSON array with exact ids: [{"id": 1, "text": "corrected text"}]. No markdown fences or extra commentary.`;

function parseOcrProofreadJSON(rawText) {
  if (!rawText) return [];
  const codeBlockMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let textToParse = codeBlockMatch ? codeBlockMatch[1] : rawText;
  const arrayMatch = textToParse.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrayMatch) textToParse = arrayMatch[0];
  try {
    const parsed = JSON.parse(textToParse.trim());
    const list = Array.isArray(parsed) ? parsed : (parsed.subtitles || parsed.results || parsed.data || []);
    return list.map(item => ({
      id: item.id !== undefined ? Number(item.id) : Number(item.index),
      text: String(item.text || item.correctedText || item.translatedText || '').trim()
    })).filter(item => Number.isFinite(item.id) && item.text);
  } catch {
    const fallback = [];
    const re = /\{\s*["']?id["']?\s*:\s*(\d+)\s*,\s*["']?(?:text|correctedText|translatedText)["']?\s*:\s*["']([\s\S]*?)["']\s*\}/gi;
    let m;
    while ((m = re.exec(rawText)) !== null) {
      fallback.push({ id: Number(m[1]), text: m[2].trim() });
    }
    return fallback;
  }
}

export async function proofreadOcrSubtitlesWithAI({
  subtitles,
  aiProvider = 'orimise',
  orimiseKey,
  orimiseBaseUrl = 'https://api.orimise.com/v1',
  geminiKey,
  aiModel = 'gemini-2.5-flash',
  keepTranslatedText = false,
  onProgress
}) {
  if (!subtitles || subtitles.length === 0) return [];
  const isOrimise = aiProvider === 'orimise';
  const apiKey = isOrimise ? orimiseKey : geminiKey;
  if (!apiKey) {
    throw new Error(isOrimise ? 'Chưa nhập Orimise API Key trong Cấu Hình AI!' : 'Chưa nhập Gemini API Key trong Cấu Hình AI!');
  }

  const batchSize = 50;
  const updated = subtitles.map(s => ({ ...s }));
  const totalBatches = Math.ceil(updated.length / batchSize);

  for (let b = 0; b < totalBatches; b++) {
    const start = b * batchSize;
    const chunk = updated.slice(start, start + batchSize);
    const payload = chunk.map(s => ({ id: s.index, text: s.originalText }));
    const userPrompt = `Fix OCR typos in these subtitle lines and return ONLY JSON array [{"id": ..., "text": "..."}]:\n${JSON.stringify(payload)}`;

    let rawText = '';
    if (isOrimise) {
      const cleanUrl = (orimiseBaseUrl || 'https://api.orimise.com/v1').replace(/\/+$/, '');
      const res = await fetchOrimise(`${cleanUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: aiModel || 'gemini-2.5-flash',
          temperature: 0.1,
          messages: [
            { role: 'system', content: OCR_PROOFREAD_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error?.message || `Orimise API lỗi ${res.status}`);
      }
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else {
      const cleanModel = aiModel || 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: OCR_PROOFREAD_SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.1 }
          })
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error?.message || `Gemini API lỗi ${res.status}`);
      }
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    const parsed = parseOcrProofreadJSON(rawText);
    const map = new Map(parsed.map(item => [item.id, item.text]));
    for (let i = 0; i < chunk.length; i++) {
      const fixed = map.get(chunk[i].index);
      if (fixed && fixed.trim()) {
        updated[start + i].originalText = fixed.trim();
        if (!keepTranslatedText) {
          updated[start + i].translatedText = fixed.trim();
        }
      }
    }

    onProgress?.(b + 1, totalBatches);
  }

  return updated;
}

const POLISH_VIETNAMESE_SYSTEM_PROMPT = `You are a Senior Vietnamese Dubbing & Subtitle Quality Editor.
Your job is to polish an already-translated Vietnamese subtitle track so it is 100% pure Vietnamese, consistent, natural for TTS voiceover, and fits each line's speaking duration ("sec").

RULES:
1. REMOVE ALL FOREIGN WORDS: Replace any leftover English/Latin foreign words (e.g. Goblin -> yêu tinh, Slime -> quái nhầy, Boss -> thủ lĩnh, Skill -> kỹ năng, Valen -> Ngõa Luân, Lilliysia -> Lệ Lệ Tư Á) and any leftover Chinese characters into natural Vietnamese / Hán-Việt.
2. FIX AWKWARD CALQUES & BROKEN PHRASES:
   - Fix unnatural Hán-Việt calques (e.g. "lôi điện chi lực" -> "sức mạnh sấm sét", "trừ khử dị kỷ" -> "diệt trừ phe đối lập", "đồ chó nhà có tang" -> "kẻ bại trận", "khôi thành chủ lỗi" -> "luyện hóa thành chủ thành khôi lỗi").
   - Fix truncated or hanging sentence endings (e.g. "... xem") using surrounding lines' context.
   - Ensure Chinese titles follow [Tên + Chức danh] (Tô sư huynh) and Western titles follow [Tước vị + Tên] (Huân tước Ngõa Luân).
3. FIT SPEAKING DURATION ("sec"): If a line is too wordy for its "sec" duration (roughly > 6 words per second), tighten it into concise, punchy spoken Vietnamese without losing meaning.
4. CONSISTENCY: Keep character names and pronouns 100% consistent across all lines.
5. OUTPUT ONLY a pure JSON array: [{"id": 1, "translatedText": "..."}]. Keep every "id" exact. No markdown or extra text.`;

export async function polishVietnameseSubtitlesWithAI({
  subtitles,
  aiProvider = 'orimise',
  orimiseKey,
  orimiseBaseUrl = 'https://api.orimise.com/v1',
  geminiKey,
  aiModel = 'gemini-2.5-flash',
  characters = [],
  onProgress
}) {
  if (!subtitles || subtitles.length === 0) return new Map();
  const isOrimise = aiProvider === 'orimise';
  const apiKey = isOrimise ? orimiseKey : geminiKey;
  if (!apiKey) {
    throw new Error(isOrimise ? 'Chưa nhập Orimise API Key trong Cấu Hình AI!' : 'Chưa nhập Gemini API Key trong Cấu Hình AI!');
  }

  const charList = (characters || [])
    .filter(c => c && c.enabled !== false && c.name)
    .slice(0, 30)
    .map(c => `${c.name}${c.role ? ` (${c.role})` : ''}`)
    .join(', ');

  const batchSize = 60;
  const totalBatches = Math.ceil(subtitles.length / batchSize);
  const resultMap = new Map();

  for (let b = 0; b < totalBatches; b++) {
    const chunk = subtitles.slice(b * batchSize, (b + 1) * batchSize);
    const payload = chunk.map(s => {
      const t1 = srtTimestampToSec(s.startTime);
      const t2 = srtTimestampToSec(s.endTime);
      const row = {
        id: s.index,
        zh: s.originalText || '',
        vi: s.translatedText || ''
      };
      if (t1 !== null && t2 !== null && t2 > t1) {
        row.sec = Number((t2 - t1).toFixed(1));
      }
      return row;
    });

    const userPrompt = JSON.stringify({
      characters_reference: charList || undefined,
      subtitles_to_polish: payload
    });

    let rawText = '';
    if (isOrimise) {
      const cleanUrl = (orimiseBaseUrl || 'https://api.orimise.com/v1').replace(/\/+$/, '');
      const res = await fetchOrimise(`${cleanUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: aiModel || 'gemini-2.5-flash',
          temperature: 0.2,
          messages: [
            { role: 'system', content: POLISH_VIETNAMESE_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error?.message || `Orimise API lỗi ${res.status}`);
      }
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else {
      const cleanModel = aiModel || 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: POLISH_VIETNAMESE_SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
          })
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error?.message || `Gemini API lỗi ${res.status}`);
      }
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    const parsed = parseJSONArrayFromText(rawText);
    parsed.forEach(item => {
      if (item.id && item.translatedText) {
        resultMap.set(item.id, item.translatedText);
      }
    });

    onProgress?.(b + 1, totalBatches);
  }

  return resultMap;
}


