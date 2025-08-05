const fetch = require('node-fetch');

const API_KEY = 'ak_12dd97ceceec3200c2b5b661c92dd559d9b0b78cb8fa0b7e';
const BASE_URL = 'https://assessment.ksensetech.com/api';

async function fetchPatients(page = 1, limit = 20, retries = 3) {
  try {
    const res = await fetch(`${BASE_URL}/patients?page=${page}&limit=${limit}`, {
      headers: { 'x-api-key': API_KEY }
    });
    if (res.status === 429) { // Rate limit
      await new Promise(r => setTimeout(r, 1000)); // Wait 1 sec before retry
      if (retries > 0) return fetchPatients(page, limit, retries - 1);
      throw new Error('Rate limited, max retries reached');
    }
    if (!res.ok) {
      if (retries > 0) {
        await new Promise(r => setTimeout(r, 500)); // Wait and retry on 5xx errors
        return fetchPatients(page, limit, retries - 1);
      }
      throw new Error(`HTTP error! status: ${res.status}`);
    }
    return res.json();
  } catch (error) {
    if (retries > 0) {
      await new Promise(r => setTimeout(r, 500));
      return fetchPatients(page, limit, retries - 1);
    }
    throw error;
  }
}

function getBPRisk(bp) {
  if (!bp || typeof bp !== 'string') return 0;
  const parts = bp.split('/');
  if (parts.length !== 2) return 0;
  const sys = Number(parts[0]);
  const dia = Number(parts[1]);
  if (isNaN(sys) || isNaN(dia)) return 0;

  if (sys >= 140 || dia >= 90) return 4;
  if ((sys >= 130 && sys <= 139) || (dia >= 80 && dia <= 89)) return 3;
  if (sys >= 120 && sys <= 129 && dia < 80) return 2;
  if (sys < 120 && dia < 80) return 1;
  return 0;
}

function getTempRisk(temp) {
  const t = Number(temp);
  if (isNaN(t)) return 0;
  if (t >= 101) return 2;
  if (t >= 99.6 && t <= 100.9) return 1;
  if (t <= 99.5) return 0;
  return 0;
}

function getAgeRisk(age) {
  const a = Number(age);
  if (isNaN(a)) return 0;
  if (a > 65) return 2;
  if (a >= 40 && a <= 65) return 1;
  if (a < 40) return 1;
  return 0;
}

function hasDataQualityIssues(patient) {
  const bp = patient.blood_pressure;
  if (!bp || !/^\d+\/\d+$/.test(bp)) return true;
  if (!patient.age || isNaN(Number(patient.age))) return true;
  if (patient.temperature === undefined || patient.temperature === null || isNaN(Number(patient.temperature))) return true;
  return false;
}

async function main() {
  let highRisk = [];
  let fever = [];
  let dataIssues = [];

  let page = 1;
  let hasNext = true;

  while (hasNext) {
    const data = await fetchPatients(page, 20);
    if (!data || !data.data) {
      console.error('Invalid data format from API');
      break;
    }

    for (const p of data.data) {
      if (hasDataQualityIssues(p)) {
        dataIssues.push(p.patient_id);
        continue;
      }
      const bpScore = getBPRisk(p.blood_pressure);
      const tempScore = getTempRisk(p.temperature);
      const ageScore = getAgeRisk(p.age);
      const totalScore = bpScore + tempScore + ageScore;

      if (totalScore >= 4) highRisk.push(p.patient_id);
      if (Number(p.temperature) >= 99.6) fever.push(p.patient_id);
    }

    hasNext = data.pagination?.hasNext;
    page++;
  }

  // Remove duplicates just in case
  highRisk = [...new Set(highRisk)];
  fever = [...new Set(fever)];
  dataIssues = [...new Set(dataIssues)];

  // Submit results
  const res = await fetch(`${BASE_URL}/submit-assessment`, {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      high_risk_patients: highRisk,
      fever_patients: fever,
      data_quality_issues: dataIssues
    })
  });

  const json = await res.json();

  console.log('Submission result:', json);
  if (json.feedback) {
    console.log('Feedback:', JSON.stringify(json.feedback, null, 2));
  }
  if (json.results?.breakdown) {
    console.log('Breakdown:', JSON.stringify(json.results.breakdown, null, 2));
  }
}

main().catch(err => console.error('Error:', err));
