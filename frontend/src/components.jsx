import React from 'react';
export const homeUrl = 'https://cs651-roomwise-lcho-fd7932e.s3.us-east-1.amazonaws.com/index.html';

export function Navigation({active, account = 'Account'}) {
  const pages = [['Home',homeUrl], ['About','about.html'], ['Contact','contact.html'], ['App','app.html'], ['Login','login.html']];
  function skipNavigation(event) {
    // The planner uses the URL fragment to switch views. Preserve the open view.
    event.preventDefault();
    document.getElementById('main-content')?.focus();
  }
  return <>
    <a className="skip-link" href="#main-content" onClick={skipNavigation}>Skip to content</a>
    <nav className="navbar navbar-expand-md" aria-label="Main navigation">
      <div className="container">
        <a className="navbar-brand" href={homeUrl}><span className="brand-icon" aria-hidden="true">R</span>Roomwise</a>
        <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#mainNav"
          aria-controls="mainNav" aria-expanded="false" aria-label="Toggle navigation"><span className="navbar-toggler-icon"/></button>
        <div className="collapse navbar-collapse" id="mainNav">
          <ul className="navbar-nav ms-auto">{pages.map(([label,url])=>
            <li className="nav-item" key={label}>
              <a className={'nav-link '+(active===label?'active ':'')+(label==='Login'?'login-link':'')}
                aria-current={active===label?'page':undefined} href={url}>{label === 'Login' ? account : label}</a>
            </li>
          )}</ul>
        </div>
      </div>
    </nav>
  </>;
}
export function Footer(){return <footer className="footer"><div className="container d-flex justify-content-between flex-wrap gap-2"><span>Roomwise</span><a href="privacy.html">Privacy and photo access</a></div></footer>}
export function PageHeading({eyebrow,title,children}){return <div className="page-intro"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{children&&<p className="muted mb-0">{children}</p>}</div>}
export function StatCard({label,value}){return <div className="panel"><div className="stat-label">{label}</div><div className="stat">{value}</div></div>}
export function WorkspaceCard({item,onToggle}){return <article className="panel work-card"><div><span className="card-tag">{item.category}</span></div><h3>{item.title}</h3><p className="muted">{item.description}</p><button className={'btn '+(item.saved?'btn-primary':'btn-outline-primary')} aria-pressed={item.saved} onClick={()=>onToggle(item.id)}>{item.saved?'Idea saved':'Save idea'}</button></article>}
export function FilterBar({value,onChange}){return <div className="filter-group" aria-label="Filter room ideas">{['All','Layout','Storage','Lighting'].map(x=><button key={x} className={value===x?'selected':''} aria-pressed={value===x} onClick={()=>onChange(x)}>{x}</button>)}</div>}
export function FormField({id,label,type='text',value,onChange,autoComplete}){return <div className="mb-3"><label className="form-label" htmlFor={id}>{label}</label><input required id={id} className="form-control" type={type} value={value} onChange={e=>onChange(e.target.value)} autoComplete={autoComplete}/></div>}
