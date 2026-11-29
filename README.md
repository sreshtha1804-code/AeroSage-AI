# 🌍 AeroSage AI – A Smart Environmental Health Assistant

**Understand the Air. Protect Your Health. Make a Difference.**

AeroSage AI is an AI-powered environmental health assistant designed to help people understand air pollution and make smarter everyday decisions to protect their health.

Developed as an individual project for **PromptWars Virtual – Challenge 6: Urban Air Quality Assistant**, powered by Hack2Skill and Google for Developers.

## 🚀 Live Demo

- **Frontend:** https://aerosageai-six.vercel.app/
- **Backend:** https://aerosage-api.onrender.com
- **GitHub Repository:** https://github.com/sreshtha1804-code/AeroSage-AI

## 🎯 Problem Statement

Air pollution is a major environmental challenge, especially in urban areas. People can find pollution readings online, but often struggle to understand what those numbers mean for their health and daily activities.

AeroSage AI bridges this gap by combining environmental data, AI-powered assistance, and practical recommendations in one platform.

## ✨ Key Features

### 🌫️ 1. Real-Time Air Quality Dashboard
- Search for cities and explore air quality information.
- View AQI and important pollutant measurements.
- Understand pollution levels through an easy-to-use dashboard.
- Explore historical air quality trends.

### 📊 2. Air Quality Forecast
- Explore forecast information for upcoming hours and days.
- Understand how air quality may change.
- Make more informed outdoor activity decisions.

### 🕒 3. Smart Daily Planner
- Identify comparatively cleaner hours for outdoor activities.
- Plan walks, exercise, and other outdoor routines based on forecast conditions.

### 🏠 4. Indoor Air Quality Recommendations
- Get practical suggestions for improving indoor air quality.
- Explore affordable ways to reduce indoor pollution exposure.
- Learn healthier indoor habits.

### 🤖 5. AI Environmental Assistant
- Ask questions about pollution and its health effects.
- Receive AI-generated explanations and recommendations.
- Get context-aware environmental guidance.

### 👨‍👩‍👧 6. Family Health Support
- Maintain household profiles.
- Explore recommendations for different household members.
- Make environmental awareness a family activity.

### 🌱 7. Environmental Impact Calculator
- Explore how everyday commuting habits affect environmental impact.
- Understand opportunities to make more sustainable choices.

## 🛠️ Technology Stack

| Category | Technologies |
|---|---|
| Frontend | React, Vite, JavaScript |
| Backend | Node.js, Express.js |
| AI Integration | Google Gemini API |
| Environmental Data | Open-Meteo / CAMS |
| Database | Supabase (optional integration) |
| Deployment | Vercel, Render |
| Version Control | Git, GitHub |

## 🧠 How It Works

1. The user searches for a city.
2. AeroSage retrieves environmental information using its backend and environmental data sources.
3. The application processes air quality information and presents understandable results.
4. Google Gemini powers the AI environmental assistant.
5. The platform provides practical suggestions to support informed everyday decisions.

**Note:** Air quality information is based on environmental data sources and modelled data, not direct readings from personal or local physical sensors. AQI values are estimates using a CPCB-style approach and should not be treated as official CPCB measurements.

## ⚙️ Run Locally

### Prerequisites
- Node.js
- npm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/sreshtha1804-code/AeroSage-AI.git
```

### 2. Open the project

```bash
cd AeroSage-AI
```

### 3. Install dependencies

```bash
npm ci
```

### 4. Configure environment variables

Create a `.env` file using the provided `.env.example` as a reference.

Configure the required variables for your environment.

Example:

```env
VITE_API_URL=http://localhost:5000
```

Configure backend secrets in the backend environment, including your Gemini API key. Refer to the project configuration for the exact variable names.

**Never commit API keys, service keys, passwords, or private environment files to GitHub.**

### 5. Start the application

Follow the available scripts in `package.json` to start the frontend and backend.

## 🔐 Security

- API secrets should be stored in environment variables.
- Backend services should validate allowed frontend origins.
- Private credentials must never be exposed in frontend code or committed to the repository.

## 🔮 Future Improvements

- Integration with additional trusted environmental data sources.
- More detailed location-based pollution insights.
- Improved personalized health recommendations.
- Enhanced predictive analytics.
- More accessibility and regional-language support.

## 🏆 Hackathon

**Event:** PromptWars Virtual  
**Platform:** Hack2Skill  
**Challenge:** Challenge 6 – Urban Air Quality Assistant  
**Powered by:** Hack2Skill and Google for Developers

## 👩‍💻 Developer

**Sreshtha Das**  
B.Tech – Computer Science and Engineering

- GitHub: https://github.com/sreshtha1804-code

---

**AeroSage AI – Understand the Air. Protect Your Health. Make a Difference.** 🌍

*Built to turn environmental information into meaningful everyday action.*
