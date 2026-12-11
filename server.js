const express = require('express');
const path = require('path');
const PDFDocument = require('pdfkit');
require('dotenv').config();

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// التحقق من حالة المفاتيح المتصلة فعلياً في الخادم
app.get('/api/status', (req, res) => {
  res.json({
    gemini: Boolean(process.env.GEMINI_API_KEY),
    openai: Boolean(process.env.OPENAI_API_KEY),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY)
  });
});

// توليد قصة الكتاب وتقسيمها إلى صفحات مع وصف دقيق لكل رسمة وثبات الشخصيات
app.post('/api/generate-story', async (req, res) => {
  try {
    const {
      idea,
      bookType = 'قصة أطفال',
      language = 'العربية',
      pagesCount = 6,
      textModel = 'gemini',
      apiKeys = {}
    } = req.body;

    if (!idea || !idea.trim()) {
      return res.status(400).json({ error: 'يرجى كتابة فكرة الكتاب أولاً.' });
    }

    const prompt = `أنت مؤلف كتب ومصمم قصص محترف. اكتب كتاباً كاملاً باللغة (${language}) من نوع (${bookType}) حول الفكرة التالية: "${idea}".
يجب أن يتكون الكتاب من ${pagesCount} صفحات داخلية بالإضافة إلى عنوان جذاب ووصف لغلاف أمامي وخلفي.
مهم جداً: ضع وصفاً بصرياً ثابتاً ومفصلاً للشخصيات الرئيسية (الملابس، الألوان، الملامح، العمر، الأسلوب الفني) واستخدمه في كل وصف رسمة لضمان ثبات شكل الشخصيات في جميع الصفحات.
أعد النتيجة بصيغة JSON صالحة فقط بدون أي نص إضافي خارج JSON، بالهيكل التالي تماماً:
{
  "title": "عنوان الكتاب",
  "subtitle": "عنوان فرعي قصير",
  "backCoverText": "نص مشوق للغلاف الخلفي",
  "characterSheet": "وصف ثابت ومفصل للشخصيات والأسلوب الفني بالإنجليزية لاستخدامه في توليد الصور",
  "frontCoverPrompt": "English detailed illustration prompt for front cover matching characterSheet, no text in image",
  "backCoverPrompt": "English detailed illustration prompt for back cover matching characterSheet, no text in image",
  "pages": [
    {
      "pageNumber": 1,
      "text": "نص الصفحة باللغة المطلوبة",
      "imagePrompt": "English detailed illustration prompt for this page scene including exact character appearance from characterSheet, no text in image"
    }
  ]
}`;

    let rawText = '';

    if (textModel === 'gemini') {
      const key = apiKeys.gemini || process.env.GEMINI_API_KEY;
      if (!key) return res.status(400).json({ error: 'مفتاح Gemini API غير متصل بعد. أضفه في الإعدادات أو في Render.' });

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json' }
          })
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'فشل الاتصال بنموذج Gemini');
      rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (textModel === 'gpt') {
      const key = apiKeys.openai || process.env.OPENAI_API_KEY;
      if (!key) return res.status(400).json({ error: 'مفتاح OpenAI (GPT) API غير متصل بعد. أضفه في الإعدادات أو في Render.' });

      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }]
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'فشل الاتصال بنموذج GPT');
      rawText = data.choices?.[0]?.message?.content || '';
    } else if (textModel === 'claude') {
      const key = apiKeys.anthropic || process.env.ANTHROPIC_API_KEY;
      if (!key) return res.status(400).json({ error: 'مفتاح Anthropic (Claude) API غير متصل بعد. أضفه في الإعدادات أو في Render.' });

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 4096,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'فشل الاتصال بنموذج Claude');
      rawText = data.content?.[0]?.text || '';
    } else {
      return res.status(400).json({ error: 'نموذج الكتابة المحدد غير مدعوم.' });
    }

    const cleaned = rawText.replace(/```json|```/g, '').trim();
    const bookData = JSON.parse(cleaned);
    res.json({ book: bookData });
  } catch (err) {
    res.status(500).json({ error: err.message || 'حدث خطأ أثناء توليد القصة.' });
  }
});

// توليد صورة حقيقية للصفحة أو الغلاف باستخدام Gemini Imagen أو OpenAI DALL-E 3
app.post('/api/generate-image', async (req, res) => {
  try {
    const {
      imagePrompt,
      characterSheet = '',
      bookType = 'قصة أطفال',
      imageModel = 'gemini-imagen',
      apiKeys = {}
    } = req.body;

    if (!imagePrompt) {
      return res.status(400).json({ error: 'وصف الصورة مطلوب.' });
    }

    const styleSuffix = bookType.includes('تلوين')
      ? 'Clean black and white coloring book line art, crisp bold outlines, pure white background, no shading, no grayscale.'
      : 'High quality children book / professional book illustration, consistent character design, rich lighting, print ready, no text or watermarks.';

    const fullPrompt = `${imagePrompt}. Character consistency reference: ${characterSheet}. Style: ${styleSuffix}`;

    if (imageModel === 'gemini-imagen') {
      const key = apiKeys.gemini || process.env.GEMINI_API_KEY;
      if (!key) return res.status(400).json({ error: 'مفتاح Gemini API غير متصل لتوليد الصور.' });

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [{ prompt: fullPrompt }],
            parameters: { sampleCount: 1, aspectRatio: '3:4' }
          })
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'فشل توليد الصورة عبر Gemini Imagen');
      const base64 = data.predictions?.[0]?.bytesBase64Encoded;
      if (!base64) throw new Error('لم يتم استلام بيانات الصورة من Gemini.');
      return res.json({ imageUrl: `data:image/png;base64,${base64}` });
    }

    if (imageModel === 'dalle3') {
      const key = apiKeys.openai || process.env.OPENAI_API_KEY;
      if (!key) return res.status(400).json({ error: 'مفتاح OpenAI API غير متصل لتوليد الصور.' });

      const response = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model: 'dall-e-3',
          prompt: fullPrompt.slice(0, 3900),
          n: 1,
          size: '1024x1024',
          response_format: 'b64_json'
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'فشل توليد الصورة عبر DALL-E 3');
      const base64 = data.data?.[0]?.b64_json;
      return res.json({ imageUrl: `data:image/png;base64,${base64}` });
    }

    return res.status(400).json({ error: 'نموذج الرسم المحدد غير مدعوم.' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'حدث خطأ أثناء توليد الصورة.' });
  }
});

// إنشاء ملف PDF جاهز للطباعة بمقاس Amazon KDP (8.5 x 11 بوصة)
app.post('/api/export-pdf', async (req, res) => {
  try {
    const { book } = req.body;
    if (!book || !Array.isArray(book.pages)) {
      return res.status(400).json({ error: 'بيانات الكتاب غير مكتملة للتصدير.' });
    }

    // مقاس KDP القياسي: 8.5 x 11 inch (612 x 792 points)
    const doc = new PDFDocument({ size: [612, 792], margin: 45 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => {
      const pdfBuffer = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="MagicBook-KDP.pdf"');
      res.send(pdfBuffer);
    });

    const drawBase64Image = (dataUrl, x, y, w, h) => {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
      const base64Data = dataUrl.split(',')[1];
      const imgBuffer = Buffer.from(base64Data, 'base64');
      doc.image(imgBuffer, x, y, { fit: [w, h], align: 'center', valign: 'center' });
      return true;
    };

    // الغلاف الأمامي
    doc.fontSize(26).text(book.title || 'MagicBook AI', { align: 'center' });
    if (book.subtitle) {
      doc.moveDown(0.4).fontSize(14).text(book.subtitle, { align: 'center' });
    }
    if (book.frontCoverImage) {
      drawBase64Image(book.frontCoverImage, 76, 150, 460, 560);
    }

    // الصفحات الداخلية
    for (const page of book.pages) {
      doc.addPage();
      if (page.imageUrl) {
        drawBase64Image(page.imageUrl, 76, 55, 460, 460);
      }
      doc.y = 540;
      doc.fontSize(15).text(page.text || '', { align: 'center', lineGap: 6 });
      doc.fontSize(10).text(`- ${page.pageNumber} -`, 45, 735, { align: 'center' });
    }

    // الغلاف الخلفي
    doc.addPage();
    if (book.backCoverImage) {
      drawBase64Image(book.backCoverImage, 136, 70, 340, 360);
    }
    doc.y = 460;
    doc.fontSize(14).text(book.backCoverText || '', { align: 'center', lineGap: 6 });

    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message || 'فشل إنشاء ملف PDF.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`MagicBook AI running on port ${PORT}`);
});
