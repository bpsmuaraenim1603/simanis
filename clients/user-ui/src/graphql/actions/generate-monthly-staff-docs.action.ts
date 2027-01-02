import { gql } from "@apollo/client";

export const GENERATE_MONTHLY_STAFF_DOCS = gql`
  mutation GenerateMonthlyStaffDocs($input: GenerateMonthlyStaffDocsInput!) {
    generateMonthlyStaffDocs(input: $input) {
      spkWord { filename base64 }
      bastWord { filename base64 }
      spkExcel { filename base64 }
      bastExcel { filename base64 }
      nomorSPK
      nomorBAST
    }
  }
`;
