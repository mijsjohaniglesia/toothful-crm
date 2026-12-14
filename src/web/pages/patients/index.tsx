import { Route, Routes } from "react-router-dom";
import "./patients.css";
import PatientList from "./List";
import { EditPatient, NewPatient } from "./PatientForm";
import Profile from "./Profile";
import ImportPatients from "./Import";
import { NewVisit, VisitDetail } from "./VisitForm";

/** Patients area. Owned by build session A. */
export default function PatientsArea() {
  return (
    <Routes>
      <Route index element={<PatientList />} />
      <Route path="new" element={<NewPatient />} />
      <Route path="import" element={<ImportPatients />} />
      <Route path=":id" element={<Profile />} />
      <Route path=":id/edit" element={<EditPatient />} />
      <Route path=":id/visit/new" element={<NewVisit />} />
      <Route path=":id/visits/:vid" element={<VisitDetail />} />
    </Routes>
  );
}
