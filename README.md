# 🤖 AI Crawl Scripts

An AI-powered web crawling and content automation toolkit designed to collect, process, and organize website data efficiently. This project streamlines data extraction workflows and provides a scalable foundation for SEO research, content generation, and automation tasks.

---

## 🚀 Features

- 🌐 Crawl web pages from one or multiple websites
- 🤖 AI-assisted content processing
- 📄 Extract structured information from HTML pages
- 🔍 SEO-friendly metadata extraction
- 📝 Export results in structured formats
- ⚡ Batch processing for multiple URLs
- 🛠 Easily configurable for different websites
- 📊 Optimized for large-scale crawling projects

---

## 🛠 Tech Stack

- JavaScript (Node.js)
- Axios / Fetch API
- Cheerio
- OpenAI / Gemini API (Optional)
- File System (JSON / CSV)
- REST APIs

---

## 📂 Project Structure

```text
scripts-ai-crawl/
│
├── src/
│   ├── crawler/
│   ├── parser/
│   ├── ai/
│   ├── utils/
│   └── config/
│
├── output/
├── logs/
├── package.json
├── .env.example
└── README.md
```

---

## ⚙️ Installation

Clone the repository

```bash
git clone https://github.com/levuduy/scripts-ai-crawl.git
```

Navigate into the project

```bash
cd scripts-ai-crawl
```

Install dependencies

```bash
npm install
```

Create environment variables

```bash
cp .env.example .env
```

Configure your API keys inside `.env`

```env
GEMINI_API_KEY=your_api_key
OPENAI_API_KEY=your_api_key
```

---

## ▶️ Usage

Run the crawler

```bash
npm start
```

or

```bash
node index.js
```

The crawler will:

1. Load target URLs
2. Download webpage content
3. Extract useful information
4. Process content using AI (optional)
5. Save structured output

---

## 📦 Output

Example output:

```text
output/
├── pages.json
├── articles.json
├── metadata.json
└── logs.txt
```

---

## 🎯 Use Cases

- SEO Automation
- AI Content Research
- Website Data Collection
- Knowledge Base Creation
- Market Research
- Content Migration
- Competitor Analysis

---

## 📈 Future Improvements

- Multi-threaded crawling
- Queue management
- Proxy rotation
- CAPTCHA handling
- Image extraction
- Sitemap generation
- AI content summarization
- Dashboard UI
- Database integration
- Docker support

---

## 🤝 Contributing

Contributions are welcome!

Feel free to fork this repository, create a feature branch, and submit a pull request.

---

## 📄 License

This project is released under the MIT License.

---

## 👨‍💻 Author

**Lê Vũ Duy**

SEO Specialist • WordPress Developer • AI Automation Enthusiast

GitHub: https://github.com/levuduy
